import ExpoModulesCore
import Foundation

public class NotificationPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PokebotsNotificationPreview")

    Constant("supported") { Bundle.main.bundleIdentifier == "xyz.pokebots.mobile" }

    // Neither the group nor the file path can be supplied by JavaScript.
    Function("replace") { (payload: String?) -> Bool in
      guard Bundle.main.bundleIdentifier == "xyz.pokebots.mobile",
            let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.xyz.pokebots.mobile")
      else { return false }
      return PreviewKeyFile(root: root).replace(payload)
    }
  }
}
