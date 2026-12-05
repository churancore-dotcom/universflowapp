package com.universeflow.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Private, bounded crash outbox. No exception messages, URLs or user data. */
object CrashReportStore {
    private const val KEY = "pending"
    private fun prefs(context: Context) = context.getSharedPreferences("crash_reports", Context.MODE_PRIVATE)

    @Synchronized
    fun read(context: Context): JSONArray = try {
        JSONArray(prefs(context).getString(KEY, "[]"))
    } catch (_: Throwable) { JSONArray() }

    @Synchronized
    fun capture(context: Context, thread: Thread, error: Throwable) {
        val old = read(context)
        val reports = JSONArray()
        for (i in maxOf(0, old.length() - 9) until old.length()) reports.put(old.getJSONObject(i))
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        reports.put(JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("timestamp", System.currentTimeMillis())
            put("name", error.javaClass.name)
            put("stack", error.stackTrace.take(40).joinToString("\n"))
            put("version", info.versionName ?: "unknown")
            put("thread", if (thread == android.os.Looper.getMainLooper().thread) "main" else "background")
        })
        // Synchronous only on the fatal path: apply() could die before disk write.
        prefs(context).edit().putString(KEY, reports.toString()).commit()
    }

    @Synchronized
    fun acknowledge(context: Context, ids: Set<String>) {
        val reports = read(context)
        val keep = JSONArray()
        for (i in 0 until reports.length()) {
            val report = reports.getJSONObject(i)
            if (!ids.contains(report.optString("id"))) keep.put(report)
        }
        prefs(context).edit().putString(KEY, keep.toString()).commit()
    }
}