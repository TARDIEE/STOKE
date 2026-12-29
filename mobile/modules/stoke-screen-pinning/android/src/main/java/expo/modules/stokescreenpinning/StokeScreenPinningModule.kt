package expo.modules.stokescreenpinning

import android.app.Activity
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

// This module only requests consumer screen pinning. It never allows kiosk mode.
class StokeScreenPinningModule : Module() {
  private data class Request(
    val activity: WeakReference<Activity>,
    val deadline: Double,
    val until: Long,
    val requestedAt: Long,
    var observedPin: Boolean = false,
    var releaseAt: Long? = null,
  )

  private val main = Handler(Looper.getMainLooper())
  private var current: Request? = null
  private val monitor = Runnable { checkRequest() }

  override fun definition() = ModuleDefinition {
    Name("StokeScreenPinning")

    AsyncFunction("requestPin") { deadline: Double -> requestPin(deadline) }.runOnQueue(Queues.MAIN)
    AsyncFunction("releasePin") { deadline: Double -> releasePin(deadline) }.runOnQueue(Queues.MAIN)

    OnActivityDestroys {
      main.post { current?.let { releasePin(it.deadline) } }
    }
  }

  private fun manager(activity: Activity): ActivityManager =
    activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager

  private fun requestPin(deadline: Double): String {
    if (!deadline.isFinite()) return "unavailable"
    val left = deadline - System.currentTimeMillis().toDouble()
    if (left <= 0 || left > 4 * 60 * 60 * 1000) return "unavailable"
    val activity = appContext.currentActivity ?: return "unavailable"
    if (activity.isFinishing || activity.isDestroyed) return "unavailable"
    val keyguard = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (keyguard?.isKeyguardLocked != false) return "unavailable"

    val activityManager = manager(activity)
    val policy = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
      ?: return "unavailable"
    // If this package is allowlisted by a device owner, startLockTask could start
    // managed kiosk mode rather than showing Android's user-consent prompt.
    if (policy.isLockTaskPermitted(activity.packageName)) return "unavailable"
    if (activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE) {
      return "already-pinned"
    }
    val now = SystemClock.elapsedRealtime()
    val pending = current
    if (pending != null && pending.releaseAt == null && pending.until > now && now - pending.requestedAt < 12_000) return "busy"
    main.removeCallbacks(monitor)
    val request = Request(WeakReference(activity), deadline, now + left.toLong(), now)
    current = request
    return try {
      activity.startLockTask()
      main.post(monitor)
      "requested"
    } catch (_: RuntimeException) {
      current = null
      "unavailable"
    }
  }

  private fun releasePin(deadline: Double) {
    val request = current ?: return
    if (request.deadline != deadline) return
    if (request.releaseAt == null) request.releaseAt = SystemClock.elapsedRealtime()
    main.removeCallbacks(monitor)
    checkRequest()
  }

  private fun checkRequest() {
    val request = current ?: return
    val activity = request.activity.get()
    if (activity == null || activity.isDestroyed) {
      current = null
      return
    }
    val now = SystemClock.elapsedRealtime()
    val mode = manager(activity).lockTaskModeState
    if (mode == ActivityManager.LOCK_TASK_MODE_LOCKED) {
      // Never try to change an enterprise-owned lock task.
      current = null
      return
    }
    if (mode == ActivityManager.LOCK_TASK_MODE_PINNED) request.observedPin = true
    if (now >= request.until && request.releaseAt == null) request.releaseAt = request.until

    val releaseAt = request.releaseAt
    if (releaseAt != null && mode == ActivityManager.LOCK_TASK_MODE_PINNED) {
      try {
        activity.stopLockTask()
        current = null
        return
      } catch (_: RuntimeException) {
        // Retry briefly. Android's manual unpin gesture remains available.
      }
    }
    if ((mode == ActivityManager.LOCK_TASK_MODE_NONE && request.observedPin) ||
      (releaseAt != null && now - releaseAt > 30_000)
    ) {
      current = null
      return
    }
    main.postDelayed(monitor, 400L)
  }
}
