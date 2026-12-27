package io.github.theyashsawarkar.sarathi.phone

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByDurationRequest
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId

/** Health Connect, read only: daily steps, sleep sessions, hourly heart rate, resting heart rate, weight. */
object Health {
  private const val PROVIDER = "com.google.android.apps.healthdata"

  val PERMISSIONS = setOf(
    HealthPermission.getReadPermission(StepsRecord::class),
    HealthPermission.getReadPermission(SleepSessionRecord::class),
    HealthPermission.getReadPermission(HeartRateRecord::class),
    HealthPermission.getReadPermission(WeightRecord::class),
  )
  private val RESTING = HealthPermission.getReadPermission(RestingHeartRateRecord::class)

  fun status(c: Context): String = when (HealthConnectClient.getSdkStatus(c, PROVIDER)) {
    HealthConnectClient.SDK_AVAILABLE -> "available"
    HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
    else -> if (android.os.Build.VERSION.SDK_INT >= 28) "not-installed" else "unsupported"
  }

  fun openInstall(c: Context) {
    val i = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$PROVIDER&url=healthconnect%3A%2F%2Fonboarding"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { c.startActivity(i) } catch (_: Exception) {}
  }

  suspend fun granted(c: Context): List<String> {
    if (status(c) != "available") return emptyList()
    val g = HealthConnectClient.getOrCreate(c).permissionController.getGrantedPermissions()
    return PERMISSIONS.filter { it in g }.map { it.substringAfterLast('.') }
  }

  fun requestIntent(c: Context): Intent =
    PermissionController.createRequestPermissionResultContract().createIntent(c, PERMISSIONS + RESTING)

  suspend fun read(c: Context, from: Long): String {
    val client = HealthConnectClient.getOrCreate(c)
    val g = client.permissionController.getGrantedPermissions()
    val zone = ZoneId.systemDefault()
    val start = Instant.ofEpochMilli(from)
    val now = Instant.now()
    val out = JSONArray()
    fun row(kind: String, at: Instant, end: Instant?, value: Double, origin: String?) =
      out.put(JSONObject().put("kind", kind).put("at", at.toEpochMilli()).put("end", end?.toEpochMilli() ?: JSONObject.NULL)
        .put("value", value).put("origin", origin ?: JSONObject.NULL))

    if (HealthPermission.getReadPermission(StepsRecord::class) in g) {
      val days = client.aggregateGroupByPeriod(
        AggregateGroupByPeriodRequest(
          metrics = setOf(StepsRecord.COUNT_TOTAL),
          timeRangeFilter = TimeRangeFilter.between(LocalDateTime.ofInstant(start, zone).toLocalDate().atStartOfDay(), LocalDateTime.ofInstant(now, zone)),
          timeRangeSlicer = Period.ofDays(1),
        ),
      )
      for (d in days) {
        val n = d.result[StepsRecord.COUNT_TOTAL] ?: continue
        row("steps", d.startTime.atZone(zone).toInstant(), null, n.toDouble(), null)
      }
    }
    if (HealthPermission.getReadPermission(SleepSessionRecord::class) in g) {
      for (s in client.readRecords(ReadRecordsRequest(SleepSessionRecord::class, TimeRangeFilter.between(start, now))).records)
        row("sleep", s.startTime, s.endTime, Duration.between(s.startTime, s.endTime).toMinutes().toDouble(), s.metadata.dataOrigin.packageName)
    }
    if (HealthPermission.getReadPermission(HeartRateRecord::class) in g) {
      val hours = client.aggregateGroupByDuration(
        AggregateGroupByDurationRequest(
          metrics = setOf(HeartRateRecord.BPM_AVG),
          timeRangeFilter = TimeRangeFilter.between(start, now),
          timeRangeSlicer = Duration.ofHours(1),
        ),
      )
      for (h in hours) {
        val bpm = h.result[HeartRateRecord.BPM_AVG] ?: continue
        row("heart_rate", h.startTime, h.endTime, bpm.toDouble(), null)
      }
    }
    if (RESTING in g) {
      for (r in client.readRecords(ReadRecordsRequest(RestingHeartRateRecord::class, TimeRangeFilter.between(start, now))).records)
        row("resting_heart_rate", r.time, null, r.beatsPerMinute.toDouble(), r.metadata.dataOrigin.packageName)
    }
    if (HealthPermission.getReadPermission(WeightRecord::class) in g) {
      for (w in client.readRecords(ReadRecordsRequest(WeightRecord::class, TimeRangeFilter.between(start, now))).records)
        row("weight", w.time, null, w.weight.inKilograms, w.metadata.dataOrigin.packageName)
    }
    return out.toString()
  }
}

/** Health Connect's "why does Sārathi ask?": opens Sārathi's About page. */
class HealthRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("sarathi://about")).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {}
    finish()
  }
}
