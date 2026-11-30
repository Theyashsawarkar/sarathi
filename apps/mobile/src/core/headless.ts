/**
 * "SarathiSync", run with no screen: when a widget's checkbox is tapped
 * (and the app isn't running), and by the hourly worker. It takes the
 * widget's queued taps into the outbox, waits a little for ekatva, sends
 * what's waiting, uploads screen time and health, and leaves the widgets
 * showing the laptop's today.
 */
import { whenUp } from "./link";
import { flush, startSync, takeWidgetTaps } from "./sync";
import { uploadHealth, uploadUsage } from "./upload";

export async function syncTask(data: { reason?: string } | null): Promise<void> {
  startSync();
  takeWidgetTaps();
  if (data?.reason === "hourly") {
    uploadUsage();
    await uploadHealth().catch(() => {});
  }
  if (await whenUp(15_000)) await flush();
}
