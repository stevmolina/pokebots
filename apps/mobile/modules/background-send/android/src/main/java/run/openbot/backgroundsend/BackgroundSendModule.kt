package run.openbot.backgroundsend

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Matches the iOS background send module. Android lets background network work finish for a short
 * time without a foreground-service notification, so `setPending` is a no-op here.
 */
class BackgroundSendModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OpenBotBackgroundSend")

    Events("onExpired")

    AsyncFunction("setPending") { _: Boolean -> }
  }
}
