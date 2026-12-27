package io.github.theyashsawarkar.sarathi.phone

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.AndroidRemoteViews
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider as GColor

/** The widgets' palette: true dark at night, parchment by day (the app's own). */
private object W {
  val ink = ColorProvider(day = Color(0xFF2A2017), night = Color(0xFFEEF0F3))
  val dim = ColorProvider(day = Color(0xFF5F5044), night = Color(0xFF9AA0AA))
  val faint = ColorProvider(day = Color(0xFF7D6D5A), night = Color(0xFF6C727C))
  val green = ColorProvider(day = Color(0xFF1E6E3F), night = Color(0xFF8EE2A6))
  val peach = ColorProvider(day = Color(0xFF9A4718), night = Color(0xFFF7B07D))
  val red = ColorProvider(day = Color(0xFFA8241C), night = Color(0xFFFF9389))
  val hiInk = ColorProvider(day = Color(0xFFFAF6EE), night = Color(0xFF111214))
}

private fun ts(size: Int, color: GColor = W.ink, bold: Boolean = false, strike: Boolean = false) =
  TextStyle(
    color = color,
    fontSize = size.sp,
    fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
    textDecoration = if (strike) TextDecoration.LineThrough else TextDecoration.None,
  )

/** The page every widget sits on: #000 / parchment, a thin line, Android's own rounding. */
@Composable
private fun Frame(pad: Int = 14, content: @Composable () -> Unit) {
  var m = GlanceModifier.fillMaxSize().appWidgetBackground().background(ImageProvider(R.drawable.sarathi_widget_bg))
  if (Build.VERSION.SDK_INT >= 31) m = m.cornerRadius(android.R.dimen.system_app_widget_background_radius)
  Box(modifier = m.padding(pad.dp)) { content() }
}

private fun open(c: Context, uri: String) =
  actionStartActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)).setPackage(c.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

@Composable
private fun Pill(text: String, onClick: androidx.glance.action.Action, main: Boolean = false) {
  Box(
    modifier = GlanceModifier
      .height(34.dp)
      .background(ImageProvider(if (main) R.drawable.sarathi_pill else R.drawable.sarathi_pill_line))
      .cornerRadius(17.dp)
      .padding(horizontal = 14.dp)
      .clickable(onClick),
    contentAlignment = Alignment.Center,
  ) { Text(text, style = ts(13, if (main) W.hiInk else W.ink, bold = true)) }
}

@Composable
private fun Check(k: KarmaItem) {
  val done = k.status == "done"
  val skipped = k.status == "skipped"
  Row(
    modifier = GlanceModifier.fillMaxWidth().padding(vertical = 5.dp)
      .let { if (!done && !skipped) it.clickable(actionRunCallback<KarmaTap>(actionParametersOf(KarmaTap.ID to k.id, KarmaTap.OP to "done"))) else it },
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Image(
      provider = ImageProvider(if (done) R.drawable.sarathi_ic_check else if (skipped) R.drawable.sarathi_ic_skipped else R.drawable.sarathi_ic_circle),
      contentDescription = if (done) "${k.title}, done" else if (skipped) "${k.title}, skipped" else "Mark ${k.title} done",
      colorFilter = ColorFilter.tint(if (done) W.green else if (skipped) W.faint else W.dim),
      modifier = GlanceModifier.size(22.dp),
    )
    Spacer(GlanceModifier.width(10.dp))
    Text(k.title, style = ts(14, if (done || skipped) W.dim else W.ink, strike = skipped), maxLines = 1, modifier = GlanceModifier.defaultWeight())
    if (k.at != null) Text(k.at, style = ts(12, W.faint))
  }
}

@Composable
private fun Empty(c: Context, text: String) {
  Column(modifier = GlanceModifier.fillMaxSize().clickable(open(c, "sarathi://")), verticalAlignment = Alignment.CenterVertically, horizontalAlignment = Alignment.CenterHorizontally) {
    Text("Sārathi", style = ts(15, bold = true))
    Text(text, style = ts(12, W.dim))
  }
}

/** Today, 4×4: today's tasks with checkboxes, the level, points, streak, next, money, outfit, the thought for the day, talk. */
class KurukshetraWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    provideContent {
      val d by WidgetStore.flow(context).collectAsState()
      Frame { Kurukshetra(context, d) }
    }
  }
}

@Composable
private fun Kurukshetra(c: Context, d: WidgetData?) {
  if (d == null) return Empty(c, "Open Sārathi once to fill this")
  Column(modifier = GlanceModifier.fillMaxSize()) {
    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Column(modifier = GlanceModifier.defaultWeight().clickable(open(c, "sarathi://"))) {
        Text("Today", style = ts(17, bold = true))
        Text(
          "Level ${d.adhyaya} · +${d.punyaToday} points · ${d.tapas}-day streak · ${d.doneCount}/${d.karma.size} done",
          style = ts(12, W.dim), maxLines = 1,
        )
      }
      Box(
        modifier = GlanceModifier.size(44.dp).background(ImageProvider(R.drawable.sarathi_pill)).cornerRadius(22.dp)
          .clickable(open(c, "sarathi://samvada?listen=1")),
        contentAlignment = Alignment.Center,
      ) {
        Image(ImageProvider(R.drawable.sarathi_ic_mic), "Talk to Sārathi", colorFilter = ColorFilter.tint(W.hiInk), modifier = GlanceModifier.size(22.dp))
      }
    }
    Spacer(GlanceModifier.height(8.dp))
    if (d.karma.isEmpty()) {
      Box(modifier = GlanceModifier.defaultWeight().fillMaxWidth(), contentAlignment = Alignment.Center) {
        Text("Nothing planned yet", style = ts(13, W.dim))
      }
    } else {
      LazyColumn(modifier = GlanceModifier.defaultWeight().fillMaxWidth()) {
        items(d.karma, itemId = { it.id.toLong() }) { k -> Check(k) }
      }
    }
    Spacer(GlanceModifier.height(6.dp))
    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Text(
        d.next?.let { "Next ${it.at ?: ""} ${it.title}".replace("  ", " ") } ?: "All done today",
        style = ts(12, if (d.next != null) W.peach else W.green, bold = true), maxLines = 1,
        modifier = GlanceModifier.defaultWeight(),
      )
      if (d.moneyLeft != null) Text("${d.moneyLeft} left", style = ts(12, if (d.moneyNegative) W.red else W.ink, bold = true))
    }
    if (d.outfit != null) Text("Wear: ${d.outfit}", style = ts(12, W.dim), maxLines = 1)
    if (d.verseMeaning != null) Text(d.verseMeaning, style = ts(12, W.faint), maxLines = 1)
  }
}

/** Next karma, 4×2: the next duty, a live countdown, Done / Skip, and the one after. */
class NextWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    provideContent {
      val d by WidgetStore.flow(context).collectAsState()
      Frame { Next(context, d) }
    }
  }
}

private fun chrono(c: Context, layout: Int, until: Long): RemoteViews =
  RemoteViews(c.packageName, layout).apply {
    val base = SystemClock.elapsedRealtime() + (until - System.currentTimeMillis())
    setChronometer(R.id.sarathi_chrono, base, null, true)
    setChronometerCountDown(R.id.sarathi_chrono, true)
  }

@Composable
private fun Next(c: Context, d: WidgetData?) {
  if (d == null) return Empty(c, "Open Sārathi once to fill this")
  val n = d.next ?: return Column(modifier = GlanceModifier.fillMaxSize().clickable(open(c, "sarathi://")), verticalAlignment = Alignment.CenterVertically) {
    Text("All done today", style = ts(17, W.green, bold = true))
    Text("+${d.punyaToday} points · ${d.tapas}-day streak", style = ts(13, W.dim))
  }
  Column(modifier = GlanceModifier.fillMaxSize()) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = GlanceModifier.fillMaxWidth()) {
      Text("NEXT${n.at?.let { " · $it" } ?: ""}", style = ts(11, W.peach, bold = true), modifier = GlanceModifier.defaultWeight())
      val at = d.nextAtMs
      if (at != null && at > System.currentTimeMillis() && at - System.currentTimeMillis() < 24 * 3600_000L)
        AndroidRemoteViews(chrono(c, R.layout.sarathi_chrono_next, at))
    }
    Text(n.title, style = ts(18, bold = true), maxLines = 2, modifier = GlanceModifier.clickable(open(c, "sarathi://")))
    Spacer(GlanceModifier.defaultWeight())
    Row(verticalAlignment = Alignment.CenterVertically, modifier = GlanceModifier.fillMaxWidth()) {
      Pill("Done", actionRunCallback<KarmaTap>(actionParametersOf(KarmaTap.ID to n.id, KarmaTap.OP to "done")), main = true)
      Spacer(GlanceModifier.width(8.dp))
      Pill("Skip", actionRunCallback<KarmaTap>(actionParametersOf(KarmaTap.ID to n.id, KarmaTap.OP to "skip")))
      Spacer(GlanceModifier.width(10.dp))
      Text(d.after?.let { "then ${it.at ?: ""} ${it.title}".replace("  ", " ") } ?: "", style = ts(12, W.dim), maxLines = 1, modifier = GlanceModifier.defaultWeight())
    }
  }
}

/** Rest, 2×2: during a workout, the rest timer (live) with −15 / +15. */
class RestWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    provideContent {
      val s by RestTimer.flow(context).collectAsState()
      Frame(pad = 12) { Rest(context, s) }
    }
  }
}

@Composable
private fun Rest(c: Context, s: RestTimer.State) {
  if (!s.running || s.endsAt <= System.currentTimeMillis()) {
    Column(modifier = GlanceModifier.fillMaxSize().clickable(open(c, "sarathi://rest")), verticalAlignment = Alignment.CenterVertically, horizontalAlignment = Alignment.CenterHorizontally) {
      Text("Rest", style = ts(16, bold = true))
      Text("starts when a set is logged", style = ts(11, W.dim))
    }
    return
  }
  Column(modifier = GlanceModifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
    Text(s.label.ifEmpty { "Rest" }, style = ts(11, W.dim), maxLines = 1)
    AndroidRemoteViews(chrono(c, R.layout.sarathi_chrono_rest, s.endsAt), modifier = GlanceModifier.defaultWeight())
    Row(verticalAlignment = Alignment.CenterVertically) {
      Pill("−15", actionRunCallback<RestTap>(actionParametersOf(RestTap.DELTA to -15)))
      Spacer(GlanceModifier.width(6.dp))
      Pill("+15", actionRunCallback<RestTap>(actionParametersOf(RestTap.DELTA to 15)))
    }
  }
}

/** Verse of the day, 4×1. */
class VerseWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    provideContent {
      val d by WidgetStore.flow(context).collectAsState()
      Frame(pad = 10) {
        Column(modifier = GlanceModifier.fillMaxSize().clickable(open(context, "sarathi://")), verticalAlignment = Alignment.CenterVertically) {
          Text(d?.verseMeaning ?: "Sārathi", style = ts(13, bold = false), maxLines = 2)
          Text("Thought for the day", style = ts(10, W.faint), maxLines = 1)
        }
      }
    }
  }
}

/** Artha, 2×2: today's allowance left; a tap logs a cash spend by voice. */
class ArthaWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    provideContent {
      val d by WidgetStore.flow(context).collectAsState()
      Frame(pad = 12) {
        Column(modifier = GlanceModifier.fillMaxSize().clickable(open(context, "sarathi://samvada?listen=1")), verticalAlignment = Alignment.CenterVertically) {
          Text("LEFT TODAY", style = ts(10, W.dim, bold = true))
          Text(d?.moneyLeft ?: "—", style = ts(24, if (d?.moneyNegative == true) W.red else W.ink, bold = true), maxLines = 1)
          Spacer(GlanceModifier.height(6.dp))
          Row(verticalAlignment = Alignment.CenterVertically) {
            Image(ImageProvider(R.drawable.sarathi_ic_mic), "Log a spend by voice", colorFilter = ColorFilter.tint(W.dim), modifier = GlanceModifier.size(16.dp))
            Spacer(GlanceModifier.width(4.dp))
            Text("log a spend", style = ts(11, W.dim))
          }
        }
      }
    }
  }
}

class KurukshetraReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = KurukshetraWidget() }
class NextReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = NextWidget() }
class RestWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = RestWidget() }
class VerseReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = VerseWidget() }
class ArthaReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = ArthaWidget() }

/**
 * A checkbox, Done or Skip on a widget: works with the app closed. The tap
 * is queued natively (with its own client id) and shown at once; then the
 * app's JS is woken (the running app, else the headless task) to send it
 * through ekatva. If neither can run now, the tap waits and goes out the
 * next time Sārathi runs.
 */
class KarmaTap : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    val id = parameters[ID] ?: return
    val op = parameters[OP] ?: "done"
    WidgetStore.tap(context, id, op)
    Widgets.updateAll(context)
    Sync.kick(context, "widget")
  }

  companion object {
    val ID = ActionParameters.Key<Int>("karmaId")
    val OP = ActionParameters.Key<String>("op")
  }
}

class RestTap : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    RestTimer.adjust(context, parameters[DELTA] ?: 0)
  }

  companion object {
    val DELTA = ActionParameters.Key<Int>("delta")
  }
}

object Widgets {
  suspend fun updateAll(c: Context) {
    KurukshetraWidget().updateAll(c)
    NextWidget().updateAll(c)
    VerseWidget().updateAll(c)
    ArthaWidget().updateAll(c)
  }

  suspend fun updateRest(c: Context) = RestWidget().updateAll(c)
}
