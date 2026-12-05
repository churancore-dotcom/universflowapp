package com.universeflow.app

import android.app.Application

class UniverseFlowApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try { CrashReportStore.capture(this, thread, error) } catch (_: Throwable) { }
            // Reporting must never swallow a fatal exception or replace Android's
            // crash handling; the next launch uploads the private saved report.
            if (previous != null) previous.uncaughtException(thread, error)
            else {
                android.os.Process.killProcess(android.os.Process.myPid())
                kotlin.system.exitProcess(10)
            }
        }
    }
}