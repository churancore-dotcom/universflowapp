package com.universeflow.app

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "CrashReports")
class CrashReportsPlugin : Plugin() {
    @PluginMethod
    fun pending(call: PluginCall) {
        call.resolve(JSObject().apply { put("reports", CrashReportStore.read(context)) })
    }

    @PluginMethod
    fun acknowledge(call: PluginCall) {
        val ids = call.getArray("ids")
        if (ids == null) { call.reject("ids required"); return }
        CrashReportStore.acknowledge(context, (0 until ids.length()).map { ids.optString(it) }.toSet())
        call.resolve()
    }
}