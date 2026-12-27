package io.github.theyashsawarkar.sarathi.phone

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Process
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/**
 * Screen time from Android's UsageStats (usage access, granted once in
 * Settings): foreground sessions per app built from the resume/pause
 * events, split at local midnight, with opens, unlocks, first and last use,
 * and minutes after bedtime.
 */
object Usage {
  fun granted(c: Context): Boolean {
    val ops = c.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.packageName)
    return mode == AppOpsManager.MODE_ALLOWED
  }

  fun openSettings(c: Context) {
    val i = Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS)
      .setData(android.net.Uri.parse("package:${c.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      c.startActivity(i)
    } catch (_: Exception) {
      c.startActivity(Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  /**
   * The app's own App info page. Android 13+ greys out usage access for apps
   * installed outside a store ("Restricted setting") until the user picks
   * ⋮ → Allow restricted settings there.
   */
  fun openAppInfo(c: Context) {
    c.startActivity(
      Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        .setData(android.net.Uri.parse("package:${c.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
  }

  private data class Session(val pkg: String, val start: Long, val end: Long)

  private fun midnight(ms: Long): Long = Calendar.getInstance().apply {
    timeInMillis = ms
    set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
  }.timeInMillis

  private fun nextMidnight(ms: Long): Long = Calendar.getInstance().apply {
    timeInMillis = midnight(ms); add(Calendar.DAY_OF_MONTH, 1)
  }.timeInMillis

  private fun dayOf(ms: Long): String = Calendar.getInstance().let {
    it.timeInMillis = ms
    "%04d-%02d-%02d".format(it.get(Calendar.YEAR), it.get(Calendar.MONTH) + 1, it.get(Calendar.DAY_OF_MONTH))
  }

  private fun overlap(a: Long, b: Long, x: Long, y: Long) = maxOf(0L, minOf(b, y) - maxOf(a, x))

  /** JSON days (see modules/sarathi-phone/index.ts UsageDayRow) from `from` to now. */
  fun read(c: Context, from: Long, bedtime: String): String {
    val now = System.currentTimeMillis()
    val usm = c.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val ev = usm.queryEvents(from, now)
    val e = UsageEvents.Event()
    val skip = homeApps(c) + "com.android.systemui"
    val sessions = ArrayList<Session>()
    val unlocks = ArrayList<Long>()
    var cur: String? = null
    var curStart = 0L
    var pausedAt = 0L
    fun close(at: Long) {
      val p = cur ?: return
      val end = if (pausedAt > 0) pausedAt else at
      if (end - curStart >= 1000) sessions.add(Session(p, curStart, end))
      cur = null; pausedAt = 0
    }
    while (ev.hasNextEvent()) {
      ev.getNextEvent(e)
      when (e.eventType) {
        UsageEvents.Event.ACTIVITY_RESUMED -> {
          if (e.packageName in skip) { close(e.timeStamp); continue }
          if (cur == e.packageName && (pausedAt == 0L || e.timeStamp - pausedAt < 3000)) { pausedAt = 0; continue }
          close(e.timeStamp)
          cur = e.packageName; curStart = e.timeStamp; pausedAt = 0
        }
        UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED ->
          if (cur == e.packageName && pausedAt == 0L) pausedAt = e.timeStamp
        UsageEvents.Event.SCREEN_NON_INTERACTIVE, UsageEvents.Event.DEVICE_SHUTDOWN -> close(e.timeStamp)
        UsageEvents.Event.KEYGUARD_HIDDEN -> unlocks.add(e.timeStamp)
      }
    }
    if (cur != null) close(now)

    val pm = c.packageManager
    val labels = HashMap<String, String>()
    fun label(p: String) = labels.getOrPut(p) {
      try { pm.getApplicationLabel(pm.getApplicationInfo(p, 0)).toString() } catch (_: PackageManager.NameNotFoundException) { p }
    }
    val bed = bedtime.split(":").let { (it.getOrNull(0)?.toIntOrNull() ?: 23) * 60 + (it.getOrNull(1)?.toIntOrNull() ?: 30) }

    val out = JSONArray()
    var dayStart = midnight(from)
    while (dayStart < now) {
      val dayEnd = nextMidnight(dayStart)
      // night: 00:00–05:00 of this day, and bedtime–24:00
      val nightA = dayStart to dayStart + 5 * 3600_000L
      val nightB = dayStart + bed * 60_000L to dayEnd
      class Acc { var ms = 0L; var opens = 0; var first = Long.MAX_VALUE; var last = 0L; var night = 0L }
      val per = LinkedHashMap<String, Acc>()
      val daySessions = JSONArray()
      for (s in sessions) {
        val a = maxOf(s.start, dayStart)
        val b = minOf(s.end, dayEnd)
        if (b <= a) continue
        val acc = per.getOrPut(s.pkg) { Acc() }
        acc.ms += b - a
        if (s.start >= dayStart) acc.opens++
        acc.first = minOf(acc.first, a)
        acc.last = maxOf(acc.last, b)
        acc.night += overlap(a, b, nightA.first, nightA.second) + overlap(a, b, nightB.first, nightB.second)
        if (b - a >= 10_000 && daySessions.length() < 400)
          daySessions.put(JSONObject().put("package", s.pkg).put("label", label(s.pkg)).put("start", a).put("end", b))
      }
      val apps = JSONArray()
      per.entries.sortedByDescending { it.value.ms }.forEach { (p, a) ->
        apps.put(
          JSONObject().put("package", p).put("label", label(p))
            .put("minutes", Math.round(a.ms / 6000.0) / 10.0)
            .put("opens", a.opens)
            .put("first", a.first).put("last", a.last)
            .put("night", Math.round(a.night / 6000.0) / 10.0),
        )
      }
      val dayUnlocks = unlocks.filter { it in dayStart until dayEnd }
      out.put(
        JSONObject()
          .put("day", dayOf(dayStart))
          .put("start", dayStart)
          .put("unlocks", dayUnlocks.size)
          .put("firstUnlock", dayUnlocks.minOrNull() ?: JSONObject.NULL)
          .put("lastUse", per.values.maxOfOrNull { it.last } ?: JSONObject.NULL)
          .put("apps", apps)
          .put("sessions", daySessions),
      )
      dayStart = dayEnd
    }
    return out.toString()
  }

  private fun homeApps(c: Context): Set<String> =
    c.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)
      .map { it.activityInfo.packageName }.toSet()
}
