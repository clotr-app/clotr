package app.clotr.jetbrains.openfiles

import app.clotr.jetbrains.ClotrProjectService
import app.clotr.jetbrains.engine.EngineBridge
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.util.Disposer
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

class ProjectCloseDuringScanTest : BasePlatformTestCase() {
    fun testClosingEngineCancelsAnActiveScanAndClosesTheContext() {
        val engine = EngineBridge.start("00112233445566778899aabbccddeeff")
        var scan: AtomicBoolean? = null
        try {
            val active = orphanScan(engine)
            scan = active
            val closeFailure = runCatching { engine.close() }.exceptionOrNull()
            assertNull("closing the engine during a scan threw $closeFailure", closeFailure)
            assertFalse("the scan kept running after the engine closed", waitForEnd(active))
            assertEngineClosed(engine)
        } finally {
            scan?.let { waitForEnd(it) }
            runCatching { engine.close() }
            engine.onScanStateForTest(null)
        }
    }

    fun testDisposingProjectServiceCancelsAnActiveScanAndClosesTheContext() {
        val service = ClotrProjectService(project)
        val engine = service.engine
        var scan: AtomicBoolean? = null
        try {
            val active = orphanScan(engine)
            scan = active
            val disposeFailure = runCatching { Disposer.dispose(service) }.exceptionOrNull()
            assertNull("disposing the project service during a scan threw $disposeFailure", disposeFailure)
            assertFalse("the scan kept running after project disposal", waitForEnd(active))
            assertEngineClosed(engine)
        } finally {
            scan?.let { waitForEnd(it) }
            runCatching { Disposer.dispose(service) }
            engine.onScanStateForTest(null)
        }
    }

    private fun orphanScan(engine: EngineBridge): AtomicBoolean {
        val started = CountDownLatch(1)
        val active = AtomicBoolean(false)
        engine.onScanStateForTest { running ->
            active.set(running)
            if (running) started.countDown()
        }
        val indicator = EmptyProgressIndicator()
        val outcome = AtomicReference("none")
        val waiter = thread(name = "Clotr project close scan test") {
            try {
                ProgressManager.getInstance().runProcess({ OffLockScan.scan(engine, bigText(100 * 1024)) }, indicator)
                outcome.set("finished")
            } catch (_cancel: ProcessCanceledException) {
                outcome.set("cancelled")
            } catch (error: Throwable) {
                outcome.set("error ${error.javaClass.name}")
            }
        }
        assertTrue("the engine scan never started", started.await(60, TimeUnit.SECONDS))
        Thread.sleep(50)
        assertTrue("the engine scan finished before it could be cancelled", active.get())
        indicator.cancel()
        waiter.join(5_000)
        assertFalse("the cancelled inspection caller did not stop", waiter.isAlive)
        assertEquals("the inspection caller should be cancelled", "cancelled", outcome.get())
        assertTrue("the orphaned engine scan should still be running", active.get())
        return active
    }

    private fun waitForEnd(scan: AtomicBoolean, timeoutSeconds: Long = 60): Boolean {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds)
        while (scan.get() && System.nanoTime() < deadline) Thread.sleep(5)
        return scan.get()
    }

    private fun assertEngineClosed(engine: EngineBridge) {
        val remainedOpen = runCatching { engine.check("key AKIA4HPQ7XZ2R6TWLJ3N") }.isSuccess
        assertFalse("the engine still answered after disposal", remainedOpen)
    }

    private fun bigText(bytes: Int): String {
        val sample = Path.of(System.getProperty("clotr.projectDirectory"), "sample", "weather-bot", "weather_bot")
        val source = Files.readString(sample.resolve("main.py")) + Files.readString(sample.resolve("settings.py"))
        val text = StringBuilder()
        var copy = 0
        while (text.length < bytes) {
            text.append(source.replace(Regex("""def (\w+)""")) { "def ${it.groupValues[1]}_close_$copy" })
            copy++
        }
        return text.substring(0, bytes)
    }
}
