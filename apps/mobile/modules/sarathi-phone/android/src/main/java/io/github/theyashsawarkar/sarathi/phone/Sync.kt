package io.github.theyashsawarkar.sarathi.phone

import android.content.Context
import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

/**
 * Waking the app's JS to send what waits (a widget's tap, the hourly
 * upload). If the app is running, its module hears it at once. Otherwise
 * the headless task "SarathiSync" runs the JS with no screen; Android may
 * refuse to start it from the background, so then a WorkManager job tries
 * it. Whatever can't go now stays queued and goes the next time Sārathi runs.
 */
object Sync {
  fun kick(c: Context, reason: String) {
    if (SarathiPhoneModule.live?.widgetAction() == true) return
    if (startHeadless(c, reason)) return
    WorkManager.getInstance(c).enqueueUniqueWork(
      "sarathi-sync-now",
      ExistingWorkPolicy.REPLACE,
      OneTimeWorkRequestBuilder<SyncWorker>()
        .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        .setInputData(workDataOf("reason" to reason))
        .build(),
    )
  }

  fun startHeadless(c: Context, reason: String): Boolean =
    try {
      c.startService(Intent(c, SyncTaskService::class.java).putExtra("reason", reason))
      HeadlessJsTaskService.acquireWakeLockNow(c)
      true
    } catch (_: Exception) {
      false
    }

  /** Every hour (and so through the night): screen time, health, the outbox. */
  fun scheduleHourly(c: Context) {
    WorkManager.getInstance(c).enqueueUniquePeriodicWork(
      "sarathi-hourly",
      ExistingPeriodicWorkPolicy.KEEP,
      PeriodicWorkRequestBuilder<SyncWorker>(1, TimeUnit.HOURS)
        .setConstraints(Constraints.Builder().build())
        .setInputData(workDataOf("reason" to "hourly"))
        .build(),
    )
  }
}

class SyncWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
  override suspend fun doWork(): Result {
    Sync.startHeadless(applicationContext, inputData.getString("reason") ?: "hourly")
    return Result.success()
  }

  override suspend fun getForegroundInfo(): androidx.work.ForegroundInfo {
    Notify.channels(applicationContext)
    val n = androidx.core.app.NotificationCompat.Builder(applicationContext, Notify.NUDGE)
      .setSmallIcon(R.drawable.sarathi_ic_stat)
      .setContentTitle("Sārathi")
      .setContentText("Sending to your laptop")
      .setSilent(true)
      .build()
    return if (android.os.Build.VERSION.SDK_INT >= 34)
      androidx.work.ForegroundInfo(4318, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    else androidx.work.ForegroundInfo(4318, n)
  }
}

/** Runs index.js's "SarathiSync" with no screen. */
class SyncTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig {
    val data = Arguments.createMap()
    data.putString("reason", intent?.getStringExtra("reason") ?: "sync")
    return HeadlessJsTaskConfig("SarathiSync", data, 60_000, true)
  }
}
