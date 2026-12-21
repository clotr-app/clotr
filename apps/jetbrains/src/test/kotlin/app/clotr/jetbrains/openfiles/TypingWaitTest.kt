package app.clotr.jetbrains.openfiles

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerImpl
import com.intellij.codeInsight.daemon.impl.DaemonProgressIndicator
import com.intellij.codeInsight.daemon.impl.HighlightingSessionImpl
import com.intellij.codeInsight.daemon.impl.HighlightInfo
import com.intellij.codeInsight.multiverse.CodeInsightContextManager
import com.intellij.openapi.application.ex.ApplicationManagerEx
import com.intellij.openapi.application.WriteActionListener
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.ProperTextRange
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiFile
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import app.clotr.jetbrains.settings.ClotrLocalState
import app.clotr.jetbrains.ClotrProjectService

/**
 * A keystroke must not wait for Clotr's check of the open file. These tests run the editor's main highlighting
 * passes, which include the Clotr inspection, on a background thread, and type while the scan runs.
 */
class TypingWaitTest : BasePlatformTestCase() {
    override fun setUp() {
        super.setUp()
        ClotrLocalState.getInstance().project(project.locationHash).apply { ignored = emptyList(); disabledFiles = emptyList() }
        myFixture.enableInspections(ClotrInspection())
    }

    override fun tearDown() {
        try {
            project.getService(ClotrProjectService::class.java).engine.onScanStateForTest(null)
        } finally {
            super.tearDown()
        }
    }

    // ---------- How long one keystroke waits ----------

    // Compare the middle of three matched rounds at each size. The median keeps one slow test-runner pause from
    // hiding a real lock wait while holding the user goal to under 50 ms over the no-check edit.
    private val ALLOWED_EXTRA_WAIT_MS = 50L

    private val SIZES = listOf(10 * 1024, 50 * 1024, 100 * 1024)
    private val ROUNDS = 3

    fun testAKeystrokeDoesNotWaitForTheCheck() {
        val lines = mutableListOf("bytes round no_check_ms with_check_ms pass_ms scan_read_lock")
        val extraBySize = mutableMapOf<Int, MutableList<Long>>()
        val scansUnderReadLock = mutableListOf<Int>()
        for (bytes in SIZES) for (round in 1..ROUNDS) {
            val noCheck = editWait(bytes, round, withCheck = false)
            val withCheck = editWait(bytes, round, withCheck = true)
            lines += "$bytes $round ${noCheck.waitMs} ${withCheck.waitMs} ${withCheck.passMs} ${withCheck.scanReadLock}"
            extraBySize.getOrPut(bytes) { mutableListOf() }.add(withCheck.waitMs - noCheck.waitMs)
            if (withCheck.scanReadLock == true) scansUnderReadLock += bytes
        }
        saveReport(lines)
        assertTrue("engine scans ran under an IDE read lock for sizes $scansUnderReadLock", scansUnderReadLock.isEmpty())
        for ((bytes, extras) in extraBySize) {
            val medianExtra = extras.sorted()[extras.size / 2]
            assertTrue(
                "a keystroke in a $bytes-byte file waited a median $medianExtra ms longer with the check; samples were $extras",
                medianExtra < ALLOWED_EXTRA_WAIT_MS,
            )
        }
    }

    private class Timing(val waitMs: Long, val passMs: Long, val scanReadLock: Boolean? = null)

    private fun editWait(bytes: Int, round: Int, withCheck: Boolean): Timing {
        val name = "typing_${bytes}_${round}_${if (withCheck) "check" else "none"}.py"
        val file = myFixture.configureByText(name, fill(bytes, round))
        val document = PsiDocumentManager.getInstance(project).getDocument(file)!!
        val pass = if (withCheck) HighlightingInBackground(file) else null
        pass?.awaitScan()
        val started = System.nanoTime()
        WriteCommandAction.runWriteCommandAction(project) { document.insertString(document.textLength / 2, "x") }
        val waitMs = (System.nanoTime() - started) / 1_000_000
        pass?.finish()
        return Timing(waitMs, pass?.passMs ?: 0, pass?.scanReadLock)
    }

    // ---------- A result for changed text ----------

    fun testAResultForTextThatChangedDuringTheScanIsDropped() {
        val key = "AKIA4HPQ7XZ2R6TWLJ3N"
        val calm = "PLACEHOLDER_NOT_KEY_"
        val text = fill(20 * 1024, 7) + "\nkey = \"$key\"\n"
        val file = myFixture.configureByText("changing.py", text)
        val document = PsiDocumentManager.getInstance(project).getDocument(file)!!
        val keyStart = text.indexOf(key)

        val pass = HighlightingInBackground(file)
        pass.awaitScan()
        assertTrue("the Clotr scan finished before the text changed", pass.scanIsRunning())
        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(keyStart, keyStart + key.length, calm)
        }
        pass.finish()
        assertFalse("the scan ran under an IDE read lock", pass.scanReadLock!!)

        // The pass that was running when the key went away mustn't hand back a warning for it.
        val stale = pass.infos.filter { it.description?.contains("AWS Access Key") == true }
        assertEquals("warnings from the scan of the old text: ${stale.map { it.startOffset }}", 0, stale.size)
        val fresh = myFixture.doHighlighting().filter { it.description?.contains("AWS Access Key") == true }
        assertEquals(0, fresh.size)
    }

    // ---------- The editor's highlighting on a background thread ----------

    /**
     * Runs the main highlighting passes for `file` on a background thread, as the editor's daemon does, and
     * cancels them when a write action starts, as the daemon's own write listener does.
     */
    private inner class HighlightingInBackground(file: PsiFile) {
        private val scanStarted = CountDownLatch(1)
        private val scanActive = AtomicBoolean(false)
        private val scanReadAccess = AtomicReference<Boolean?>()
        private val result = AtomicReference<List<HighlightInfo>>(emptyList())
        private val failure = AtomicReference<Throwable>()
        private val indicator = DaemonProgressIndicator()
        private val listening = Disposer.newDisposable()
        private var passStartedNanos = 0L
        var passMs = 0L
            private set
        val infos: List<HighlightInfo> get() = result.get()
        private val worker: Thread
        private val engine = project.getService(ClotrProjectService::class.java).engine

        init {
            engine.onScanStateForTest { started ->
                if (started) {
                    scanReadAccess.set(ApplicationManagerEx.getApplicationEx().isReadAccessAllowed)
                    scanActive.set(true)
                    scanStarted.countDown()
                } else {
                    scanActive.set(false)
                }
            }
            ApplicationManagerEx.getApplicationEx().addWriteActionListener(object : WriteActionListener {
                override fun beforeWriteActionStart(action: Class<*>) = indicator.cancel()
            }, listening)
            val document = PsiDocumentManager.getInstance(project).getDocument(file)!!
            val daemon = DaemonCodeAnalyzer.getInstance(project) as DaemonCodeAnalyzerImpl
            val context = CodeInsightContextManager.getInstance(project).getCodeInsightContext(file.viewProvider)
            val editor = myFixture.editor
            passStartedNanos = System.nanoTime()
            worker = thread(name = "Clotr typing test highlighting") {
                try {
                    ProgressManager.getInstance().runProcess({
                        HighlightingSessionImpl.runInsideHighlightingSession(
                            file,
                            context,
                            editor.colorsScheme,
                            ProperTextRange.create(0, document.textLength),
                            false,
                        ) {
                            result.set(daemon.runMainPasses(file, document, indicator))
                        }
                    }, indicator)
                } catch (_cancel: ProcessCanceledException) {
                    // The edit cancelled the pass, as it does in the editor.
                } catch (error: Throwable) {
                    failure.set(error)
                } finally {
                    passMs = (System.nanoTime() - passStartedNanos) / 1_000_000
                }
            }
        }

        fun awaitScan() {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60)
            while (!scanStarted.await(10, TimeUnit.MILLISECONDS) && failure.get() == null && System.nanoTime() < deadline) {
                // Keep checking worker failures while the editor starts the inspection pass.
            }
            failure.get()?.let { throw AssertionError("highlighting failed before the Clotr scan", it) }
            assertTrue("the Clotr engine scan never started", scanStarted.count == 0L)
            Thread.sleep(20)
            assertTrue("the Clotr engine scan finished before the keystroke", scanActive.get())
        }

        fun finish() {
            worker.join(60_000)
            Disposer.dispose(listening)
            engine.onScanStateForTest(null)
            assertFalse("the editor's highlighting pass did not finish", worker.isAlive)
            failure.get()?.let { throw it }
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60)
            while (scanActive.get() && System.nanoTime() < deadline) Thread.sleep(2)
            assertFalse("the Clotr engine scan did not finish", scanActive.get())
        }

        fun scanIsRunning(): Boolean = scanActive.get()
        val scanReadLock: Boolean? get() = scanReadAccess.get()
    }

    // ---------- Text to type in ----------

    // The plugin's sample bot, repeated to `bytes`, with every function renamed so each round is new text
    // (the engine remembers text it has just checked).
    private fun fill(bytes: Int, round: Int): String {
        val sample = Path.of(System.getProperty("clotr.projectDirectory"), "sample", "weather-bot", "weather_bot")
        val source = Files.readString(sample.resolve("main.py")) + Files.readString(sample.resolve("settings.py"))
        val out = StringBuilder()
        var copy = 0
        while (out.length < bytes) {
            out.append(source.replace(Regex("""def (\w+)""")) { "def ${it.groupValues[1]}_r${round}_$copy" })
            copy++
        }
        return out.substring(0, bytes)
    }

    private fun saveReport(lines: List<String>) {
        val reports = Path.of(System.getProperty("clotr.buildDirectory"), "reports")
        Files.createDirectories(reports)
        Files.write(reports.resolve("typing-wait.txt"), lines)
        lines.forEach(::println)
    }
}
