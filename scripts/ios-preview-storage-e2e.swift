// Run from the repository root on a Mac:
// cat apps/mobile/modules/notification-preview/ios/PreviewKeyFile.swift scripts/ios-preview-storage-e2e.swift | swift -
import Foundation

let manager = FileManager.default
let directory = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
try manager.createDirectory(at: directory, withIntermediateDirectories: false)
defer { try? manager.removeItem(at: directory) }
let storage = PreviewKeyFile(root: directory)
let target = directory.appendingPathComponent("push-notifications.json")
let sample = #"{"version":1,"servers":[{"serverId":"fixture"}]}"#
let empty = #"{"version":1,"servers":[]}"#
for payload in [sample, sample, empty] {
  precondition(storage.replace(payload))
  let readBack = try Data(contentsOf: target)
  precondition(readBack == Data(payload.utf8))
  let attributes = try target.resourceValues(forKeys: [.isExcludedFromBackupKey])
  precondition(attributes.isExcludedFromBackup == true)
}
precondition(storage.replace(nil))
precondition(!manager.fileExists(atPath: target.path))
precondition(storage.replace(nil))
precondition(!PreviewKeyFile(root: directory.appendingPathComponent("missing")).replace(sample))
let output = URL(fileURLWithPath: ".openbot-build/ios-preview-storage-e2e", isDirectory: true)
try manager.createDirectory(at: output, withIntermediateDirectories: true)
try Data(#"{"passed":true,"writes":3,"removals":2,"failedWriteDetected":true}"#.utf8)
  .write(to: output.appendingPathComponent("report.json"), options: .atomic)
print("Preview key storage passed")
