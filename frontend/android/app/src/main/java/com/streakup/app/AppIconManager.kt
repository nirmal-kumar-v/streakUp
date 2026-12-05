package com.streakup.app

import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.util.Log

/**
 * Safely switches the Android home-screen launcher icon between:
 * - Normal StreakUp logo (.MainActivityNormal) when today's streak is completed (completedToday > 0)
 * - Spiderweb logo (.MainActivitySpiderweb) when today's streak is NOT completed yet (completedToday == 0)
 *
 * IMPORTANT: Never disables the active launcher alias while the app is in the foreground,
 * because Android kills the foreground task when its launcher alias is disabled.
 * Instead, desired state is saved and applied safely in MainActivity.onStop() or background worker.
 */
object AppIconManager {
    private const val TAG = "AppIconManager"
    private const val PREFS_NAME = "streakup_icon_prefs"
    private const val KEY_DESIRED_COMPLETED = "desired_completed_today"
    private const val ALIAS_NORMAL = "com.streakup.app.MainActivityNormal"
    private const val ALIAS_SPIDERWEB = "com.streakup.app.MainActivitySpiderweb"

    fun setDesiredIconState(context: Context, isStreakCompletedToday: Boolean) {
        try {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(KEY_DESIRED_COMPLETED, isStreakCompletedToday).apply()
        } catch (_: Exception) {}
    }

    fun applyPendingIconIfBackgrounded(context: Context, forceApplyOnStop: Boolean = false) {
        try {
            val appCtx = context.applicationContext
            if (!forceApplyOnStop && isAppInForeground(appCtx)) {
                return // Defer until app goes to background so foreground never closes
            }
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (!prefs.contains(KEY_DESIRED_COMPLETED)) return
            val isStreakCompletedToday = prefs.getBoolean(KEY_DESIRED_COMPLETED, true)
            syncLauncherIconInternal(appCtx, isStreakCompletedToday)
        } catch (e: Exception) {
            Log.w(TAG, "Deferred launcher icon check failed safely: ${e.message}")
        }
    }

    fun syncLauncherIcon(context: Context, isStreakCompletedToday: Boolean) {
        setDesiredIconState(context, isStreakCompletedToday)
        // Only apply immediately if app is NOT in the foreground; otherwise MainActivity.onStop() will apply it.
        applyPendingIconIfBackgrounded(context, forceApplyOnStop = false)
    }

    private fun isAppInForeground(context: Context): Boolean {
        return try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return true
            val procs = am.runningAppProcesses ?: return false
            val pkg = context.packageName
            procs.any {
                it.processName == pkg &&
                    it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            }
        } catch (_: Exception) {
            true
        }
    }

    private fun syncLauncherIconInternal(appCtx: Context, isStreakCompletedToday: Boolean) {
        val pm = appCtx.packageManager

        val normalComp = ComponentName(appCtx.packageName, ALIAS_NORMAL)
        val spiderwebComp = ComponentName(appCtx.packageName, ALIAS_SPIDERWEB)

        val targetEnable = if (isStreakCompletedToday) normalComp else spiderwebComp
        val targetDisable = if (isStreakCompletedToday) spiderwebComp else normalComp

        val currentEnableState = pm.getComponentEnabledSetting(targetEnable)
        val currentDisableState = pm.getComponentEnabledSetting(targetDisable)

        val alreadyEnabled = currentEnableState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
            (isStreakCompletedToday && currentEnableState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)
        val alreadyDisabled = currentDisableState == PackageManager.COMPONENT_ENABLED_STATE_DISABLED

        if (alreadyEnabled && alreadyDisabled) {
            return
        }

        // Enable target alias FIRST, then disable the other alias
        pm.setComponentEnabledSetting(
            targetEnable,
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP
        )
        pm.setComponentEnabledSetting(
            targetDisable,
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP
        )
        Log.d(TAG, "Switched launcher icon to ${if (isStreakCompletedToday) "NORMAL" else "SPIDERWEB"}")
    }
}
