package io.github.theyashsawarkar.sarathi.phone

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.UUID

/**
 * What the widgets draw (pushed by the app whenever today changes; the
 * widgets never poll) and the taps made on them that the app hasn't taken
 * yet. Both in one SharedPreferences file, so a tap survives the process
 * dying before the app's JS runs.
 */
object WidgetStore {
  private const val FILE = "sarathi.widgets"
  private const val DATA = "data"
  private const val ACTIONS = "actions"
  private val lock = Any()
  private var flow: MutableStateFlow<WidgetData?>? = null

  private fun prefs(c: Context): SharedPreferences =
    c.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun flow(c: Context): StateFlow<WidgetData?> = synchronized(lock) {
    flow ?: MutableStateFlow(WidgetData.parse(prefs(c).getString(DATA, null))).also { flow = it }
  }

  fun set(c: Context, json: String) {
    synchronized(lock) {
      prefs(c).edit().putString(DATA, json).apply()
      (flow ?: MutableStateFlow<WidgetData?>(null).also { flow = it }).value = WidgetData.parse(json)
    }
  }

  fun current(c: Context): WidgetData? = flow(c).value

  /** A Done/Skip from a widget: queued with its own client id, and shown at once. */
  fun tap(c: Context, karmaId: Int, op: String) {
    synchronized(lock) {
      val p = prefs(c)
      val list = try { JSONArray(p.getString(ACTIONS, "[]")) } catch (_: Exception) { JSONArray() }
      list.put(
        JSONObject()
          .put("clientId", "w-${UUID.randomUUID()}")
          .put("op", op)
          .put("karmaId", karmaId)
          .put("at", System.currentTimeMillis()),
      )
      p.edit().putString(ACTIONS, list.toString()).apply()
      val now = current(c) ?: return
      val next = now.withStatus(karmaId, if (op == "done") "done" else "skipped")
      p.edit().putString(DATA, next.json.toString()).apply()
      flow?.value = next
    }
  }

  /** The queued taps (JSON), cleared: the app's outbox has them now. */
  fun take(c: Context): String = synchronized(lock) {
    val p = prefs(c)
    val s = p.getString(ACTIONS, "[]") ?: "[]"
    p.edit().putString(ACTIONS, "[]").apply()
    s
  }
}

data class KarmaItem(val id: Int, val title: String, val at: String?, val area: String, val status: String)

class WidgetData(val json: JSONObject) {
  val day = json.optString("day")
  val adhyaya = json.optInt("adhyaya", 1)
  val stage = json.optString("stage")
  val punyaToday = json.optInt("punyaToday")
  val tapas = json.optInt("tapas")
  val karma: List<KarmaItem> = json.optJSONArray("karma")?.let { a ->
    (0 until a.length()).map { i ->
      val k = a.getJSONObject(i)
      KarmaItem(k.optInt("id"), k.optString("title"), k.optStr("at"), k.optString("area"), k.optString("status"))
    }
  } ?: emptyList()
  val next: KarmaItem? = json.optJSONObject("next")?.let {
    KarmaItem(it.optInt("id"), it.optString("title"), it.optStr("at"), "", "pending")
  }
  val nextAtMs: Long? = json.optJSONObject("next")?.let { if (it.isNull("atMs")) null else it.optLong("atMs") }
  val after: KarmaItem? = json.optJSONObject("after")?.let {
    KarmaItem(it.optInt("id"), it.optString("title"), it.optStr("at"), "", "pending")
  }
  val moneyLeft: String? = json.optJSONObject("money")?.optStr("leftText")
  val moneyNegative: Boolean = (json.optJSONObject("money")?.optLong("left") ?: 0L) < 0
  val verse: String? = json.optJSONObject("verse")?.optStr("sanskrit")
  val verseMeaning: String? = json.optJSONObject("verse")?.optStr("translation")
  val verseId: String? = json.optJSONObject("verse")?.optStr("id")
  val outfit: String? = json.optStr("outfit")

  val doneCount get() = karma.count { it.status == "done" }

  /** The same day with one karma marked, and next/after worked out again. */
  fun withStatus(id: Int, status: String): WidgetData {
    val j = JSONObject(json.toString())
    val arr = j.optJSONArray("karma") ?: JSONArray()
    for (i in 0 until arr.length()) {
      val k = arr.getJSONObject(i)
      if (k.optInt("id") == id) k.put("status", status)
    }
    val now = Calendar.getInstance().let { "%02d:%02d".format(it.get(Calendar.HOUR_OF_DAY), it.get(Calendar.MINUTE)) }
    val pending = (0 until arr.length()).map { arr.getJSONObject(it) }.filter { it.optString("status") == "pending" }
    val n = pending.firstOrNull { it.isNull("at") || it.optString("at") >= now } ?: pending.firstOrNull()
    if (n == null) j.put("next", JSONObject.NULL) else {
      j.put("next", JSONObject().put("id", n.optInt("id")).put("title", n.optString("title")).put("at", n.opt("at")).put("atMs", atMs(day, n.optStr("at")) ?: JSONObject.NULL))
    }
    val a = pending.firstOrNull { it !== n && (n == null || it.isNull("at") || n.isNull("at") || it.optString("at") >= n.optString("at")) }
    j.put("after", a?.let { JSONObject().put("id", it.optInt("id")).put("title", it.optString("title")).put("at", it.opt("at")) } ?: JSONObject.NULL)
    return WidgetData(j)
  }

  companion object {
    fun parse(s: String?): WidgetData? = try { s?.let { WidgetData(JSONObject(it)) } } catch (_: Exception) { null }

    fun atMs(day: String, at: String?): Long? {
      if (at == null || day.length < 10 || at.length < 5) return null
      return Calendar.getInstance().apply {
        set(day.substring(0, 4).toInt(), day.substring(5, 7).toInt() - 1, day.substring(8, 10).toInt(),
          at.substring(0, 2).toInt(), at.substring(3, 5).toInt(), 0)
        set(Calendar.MILLISECOND, 0)
      }.timeInMillis
    }
  }
}

internal fun JSONObject.optStr(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }
