import ExpoModulesCore
import Foundation

public class NotificationPreviewModule: Module {
  private static func appGroup(for bundleIdentifier: String? = Bundle.main.bundleIdentifier) -> String? {
    switch bundleIdentifier {
    case "xyz.pokebots.mobile": return "group.xyz.pokebots.mobile"
    case "run.openbot.mobile": return "group.run.openbot.mobile"
    default: return nil
    }
  }

  public func definition() -> ModuleDefinition {
    Name("PokebotsNotificationPreview")

    Constant("supported") { Self.appGroup() != nil }

    // Neither the group nor the file path can be supplied by JavaScript.
    Function("replace") { (payload: String?) -> Bool in
      guard let group = Self.appGroup(),
            let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
      else { return false }
      return PreviewKeyFile(root: root).replace(payload)
    }
  }
}
