package com.streakup.app

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.util.Log

/**
 * Safely switches the Android home-screen launcher icon between:
 * - Normal StreakUp logo (.MainActivityNormal) when today's streak is completed (completedToday > 0)
 * - Spiderweb logo (.MainActivitySpiderweb) when today's streak is NOT completed yet (completedToday == 0)
 */
object AppIconManager {
    private const val TAG = "AppIconManager"
    private const val ALIAS_NORMAL = "com.streakup.app.MainActivityNormal"
    private const val ALIAS_SPIDERWEB = "com.streakup.app.MainActivitySpiderweb"

    fun syncLauncherIcon(context: Context, isStreakCompletedToday: Boolean) {
        try {
            val appCtx = context.applicationContext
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
                return // No change needed — avoids unnecessary launcher refresh
            }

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
        } catch (e: Exception) {
            Log.w(TAG, "Failed to update launcher icon safely: ${e.message}")
        }
    }
}

