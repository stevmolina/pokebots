import Foundation

/// The notification service can run while the phone is locked after its first unlock.
struct PreviewKeyFile {
  let root: URL

  func replace(_ payload: String?) -> Bool {
    var file = root.appendingPathComponent("push-notifications.json", isDirectory: false)
    do {
      guard let payload else {
        do {
          try FileManager.default.removeItem(at: file)
        } catch CocoaError.fileNoSuchFile {
          return true
        }
        return !FileManager.default.fileExists(atPath: file.path)
      }
      let data = Data(payload.utf8)
      var needsWrite = (try? Data(contentsOf: file)) != data
      #if os(iOS)
      if !needsWrite {
        let protection = (try? file.resourceValues(forKeys: [.fileProtectionKey]))?.fileProtection
        needsWrite = protection != .completeUntilFirstUserAuthentication
      }
      #endif
      if needsWrite {
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      }
      var attributes = URLResourceValues()
      attributes.isExcludedFromBackup = true
      try file.setResourceValues(attributes)
      return try Data(contentsOf: file) == data
    } catch {
      // Do not return an error that can contain a container path or key data.
      return false
    }
  }
}
