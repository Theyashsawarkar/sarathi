package io.github.theyashsawarkar.sarathi.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The rest timer between sets. Native, so it keeps counting with the app
 * closed: a foreground notification (a live countdown with −15 / +15 /
 * Skip, on the lock screen too), a vibration at 10 s and a longer one at 0,
 * and the Rest widget. The app (and later the gym screens) start it.
 */
object RestTimer {
  data class State(val running: Boolean, val endsAt: Long, val total: Int, val label: String, val next: String)

  private const val FILE = "sarathi.rest"
  private var flow: MutableStateFlow<State>? = null
  /** the module's listener (JS "onRest") */
  var onChange: (() -> Unit)? = null

  private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun flow(c: Context): StateFlow<State> = flow ?: MutableStateFlow(load(c)).also { flow = it }

  fun state(c: Context): State = flow(c).value

  private fun load(c: Context): State {
    val p = prefs(c)
    val s = State(p.getBoolean("running", false), p.getLong("endsAt", 0), p.getInt("total", 0), p.getString("label", "") ?: "", p.getString("next", "") ?: "")
    return if (s.running && s.endsAt < System.currentTimeMillis()) s.copy(running = false) else s
  }

  private fun save(c: Context, s: State) {
    prefs(c).edit().putBoolean("running", s.running).putLong("endsAt", s.endsAt).putInt("total", s.total)
      .putString("label", s.label).putString("next", s.next).apply()
    (flow ?: MutableStateFlow(s).also { flow = it }).value = s
    onChange?.invoke()
    CoroutineScope(Dispatchers.Default).launch { runCatching { Widgets.updateRest(c.applicationContext) } }
  }

  fun start(c: Context, seconds: Int, label: String, next: String) {
    val s = seconds.coerceIn(5, 3600)
    save(c, State(true, System.currentTimeMillis() + s * 1000L, s, label, next))
    val i = Intent(c, RestService::class.java)
    if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
  }

  fun adjust(c: Context, delta: Int) {
    val s = state(c)
    if (!s.running) return
    val ends = maxOf(System.currentTimeMillis() + 1000L, s.endsAt + delta * 1000L)
    save(c, s.copy(endsAt = ends, total = s.total + delta))
    c.startService(Intent(c, RestService::class.java))
  }

  fun stop(c: Context, finished: Boolean = false) {
    val s = state(c)
    save(c, s.copy(running = false))
    c.stopService(Intent(c, RestService::class.java))
    if (finished) Notify.post(c, "rest-done", "Rest over", s.next.ifEmpty { "Next set" }, Notify.REST_DONE)
  }
}

class RestService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private val warn = Runnable { buzz(longArrayOf(0, 120, 90, 120)) }
  private val end = Runnable {
    buzz(longArrayOf(0, 450, 150, 450))
    RestTimer.stop(this, finished = true)
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val s = RestTimer.state(this)
    val n = notification(s)
    if (Build.VERSION.SDK_INT >= 34)
      startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    else startForeground(ID, n)
    if (!s.running) {
      stopSelf()
      return START_NOT_STICKY
    }
    handler.removeCallbacks(warn)
    handler.removeCallbacks(end)
    val left = s.endsAt - System.currentTimeMillis()
    if (left > 10_000) handler.postDelayed(warn, left - 10_000)
    handler.postDelayed(end, maxOf(0, left))
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(warn)
    handler.removeCallbacks(end)
    super.onDestroy()
  }

  private fun buzz(pattern: LongArray) {
    val v = if (Build.VERSION.SDK_INT >= 31) (getSystemService(VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
    else @Suppress("DEPRECATION") (getSystemService(VIBRATOR_SERVICE) as Vibrator)
    v.vibrate(VibrationEffect.createWaveform(pattern, -1))
  }

  private fun action(what: String, delta: Int, code: Int): PendingIntent =
    PendingIntent.getBroadcast(
      this, code,
      Intent(this, RestActionReceiver::class.java).setAction(what).putExtra("delta", delta),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  private fun notification(s: RestTimer.State): Notification {
    Notify.channels(this)
    val open = PendingIntent.getActivity(
      this, 7,
      Intent(Intent.ACTION_VIEW, Uri.parse("sarathi://rest")).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(this, Notify.REST)
      .setSmallIcon(R.drawable.sarathi_ic_stat)
      .setContentTitle(s.label.ifEmpty { "Rest" })
      .setContentText(if (s.next.isNotEmpty()) "Next: ${s.next}" else "Between sets")
      .setUsesChronometer(true)
      .setChronometerCountDown(true)
      .setWhen(s.endsAt)
      .setShowWhen(true)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(open)
      .addAction(0, "−15 s", action(MINUS, -15, 1))
      .addAction(0, "+15 s", action(PLUS, 15, 2))
      .addAction(0, "Skip", action(SKIP, 0, 3))
      .build()
  }

  companion object {
    const val ID = 4317
    const val MINUS = "sarathi.rest.minus"
    const val PLUS = "sarathi.rest.plus"
    const val SKIP = "sarathi.rest.skip"
  }
}

class RestActionReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    when (i.action) {
      RestService.SKIP -> RestTimer.stop(c)
      else -> RestTimer.adjust(c, i.getIntExtra("delta", 0))
    }
  }
}

/** Plain notifications: karma times and nudges from the laptop, and "rest over". */
object Notify {
  const val REST = "rest"
  const val NUDGE = "nudges"
  const val REST_DONE = "rest-done"

  fun channels(c: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val m = c.getSystemService(NotificationManager::class.java)
    m.createNotificationChannel(NotificationChannel(REST, "Rest timer", NotificationManager.IMPORTANCE_LOW).apply {
      description = "The countdown between sets"
      setShowBadge(false)
    })
    m.createNotificationChannel(NotificationChannel(REST_DONE, "Rest over", NotificationManager.IMPORTANCE_HIGH))
    m.createNotificationChannel(NotificationChannel(NUDGE, "Tasks and nudges", NotificationManager.IMPORTANCE_DEFAULT))
  }

  fun can(c: Context): Boolean =
    androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled()

  fun post(c: Context, tag: String, title: String, body: String, channel: String = NUDGE) {
    if (!can(c)) return
    channels(c)
    val open = PendingIntent.getActivity(
      c, tag.hashCode(),
      (c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE,
    )
    val n = NotificationCompat.Builder(c, channel)
      .setSmallIcon(R.drawable.sarathi_ic_stat)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setContentIntent(open)
      .build()
    try {
      androidx.core.app.NotificationManagerCompat.from(c).notify(tag, 1, n)
    } catch (_: SecurityException) {
    }
  }
}
