package app.clotr.jetbrains.openfiles

import app.clotr.jetbrains.engine.EngineBridge
import app.clotr.jetbrains.engine.Scan
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.util.ProgressIndicatorUtils
import com.intellij.util.concurrency.AppExecutorUtil
import java.util.concurrent.Callable

// ---------- Scanning an open file without holding up typing ----------

/**
 * Runs the engine's scan on Clotr's own thread, which holds no IDE lock, while the inspection's read action
 * waits for it. A keystroke cancels the highlighting pass, the wait stops at once, and the read action ends,
 * so the edit never waits for the scan. The pass that runs after the edit checks the new text.
 */
internal object OffLockScan {
    // One thread, since the engine answers one question at a time anyway.
    private val executor = AppExecutorUtil.createBoundedApplicationPoolExecutor("Clotr open-file scan", 1)

    fun scan(engine: EngineBridge, text: String): Scan {
        val job = executor.submit(Callable { runScan(engine, text) })
        try {
            return ProgressIndicatorUtils.awaitWithCheckCanceled(job)
        } catch (cancel: ProcessCanceledException) {
            // A scan still waiting its turn never starts. One already running finishes on its own thread.
            job.cancel(false)
            throw cancel
        }
    }

    private fun runScan(engine: EngineBridge, text: String): Scan = engine.scan(text)
}
