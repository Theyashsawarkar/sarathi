package io.github.theyashsawarkar.sarathi.phone

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The JS face of all of it (typed in modules/sarathi-phone/index.ts). */
class SarathiPhoneModule : Module() {
  private val ctx: Context
    get() = requireNotNull(appContext.reactContext) { "no React context" }.applicationContext

  private var healthPromise: Promise? = null

  /** The widget's tap while the app's JS runs: tell it at once. */
  fun widgetAction(): Boolean = try {
    sendEvent("onWidgetAction", mapOf("json" to "[]"))
    true
  } catch (_: Exception) {
    false
  }

  override fun definition() = ModuleDefinition {
    Name("SarathiPhone")
    Events("onWidgetAction", "onRest")

    OnCreate {
      live = this@SarathiPhoneModule
      RestTimer.onChange = {
        try { sendEvent("onRest", mapOf("json" to "{}")) } catch (_: Exception) {}
      }
    }
    OnDestroy {
      if (live === this@SarathiPhoneModule) live = null
      RestTimer.onChange = null
    }

    AsyncFunction("setWidgetData") Coroutine { json: String ->
      WidgetStore.set(ctx, json)
      withContext(Dispatchers.Default) { Widgets.updateAll(ctx) }
    }
    Function("takeWidgetActions") { WidgetStore.take(ctx) }
    Function("scheduleSync") { Sync.scheduleHourly(ctx) }

    Function("usageAccess") { Usage.granted(ctx) }
    Function("openUsageAccess") { Usage.openSettings(ctx) }
    Function("openAppInfo") { Usage.openAppInfo(ctx) }
    Function("readUsage") { from: Double, bedtime: String -> Usage.read(ctx, from.toLong(), bedtime) }

    Function("healthStatus") { Health.status(ctx) }
    AsyncFunction("healthGranted") Coroutine { -> Health.granted(ctx) }
    AsyncFunction("requestHealth") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || Health.status(ctx) != "available") {
        promise.reject("ERR_HEALTH", "Health Connect isn't available on this phone", null)
        return@AsyncFunction
      }
      healthPromise?.reject("ERR_HEALTH", "asked again", null)
      healthPromise = promise
      activity.startActivityForResult(Health.requestIntent(ctx), HEALTH_REQUEST)
    }
    OnActivityResult { _, payload ->
      if (payload.requestCode != HEALTH_REQUEST) return@OnActivityResult
      val p = healthPromise ?: return@OnActivityResult
      healthPromise = null
      CoroutineScope(Dispatchers.Default).launch {
        try { p.resolve(Health.granted(ctx)) } catch (e: Exception) { p.reject("ERR_HEALTH", e.message ?: "failed", e) }
      }
    }
    Function("openHealthInstall") { Health.openInstall(ctx) }
    AsyncFunction("readHealth") Coroutine { from: Double -> Health.read(ctx, from.toLong()) }

    Function("startRest") { seconds: Int, label: String, next: String ->
      try { RestTimer.start(ctx, seconds, label, next) } catch (_: Exception) {}
    }
    Function("adjustRest") { delta: Int -> RestTimer.adjust(ctx, delta) }
    Function("stopRest") { RestTimer.stop(ctx) }
    Function("restState") {
      val s = RestTimer.state(ctx)
      mapOf("running" to s.running, "endsAt" to s.endsAt.toDouble(), "total" to s.total, "label" to s.label, "next" to s.next)
    }

    Function("notify") { tag: String, title: String, body: String -> Notify.post(ctx, tag, title, body) }
    Function("canNotify") { Notify.can(ctx) }
  }

  companion object {
    const val HEALTH_REQUEST = 4317
    @Volatile var live: SarathiPhoneModule? = null
  }
}

