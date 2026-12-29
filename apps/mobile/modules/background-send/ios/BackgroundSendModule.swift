import ExpoModulesCore
import UIKit

/// Requests short iOS background execution time while outgoing chat messages or attachments finish
/// sending after the user leaves the app. All calls run on the main queue.
private final class BackgroundSendMonitor {
  private var pending = false
  private var task: UIBackgroundTaskIdentifier = .invalid
  private var observers: [NSObjectProtocol] = []
  var onExpired: (() -> Void)?

  func observe() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) {
        [weak self] _ in self?.enterBackground()
      },
      center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) {
        [weak self] _ in self?.endTask()
      },
    ]
    if pending, UIApplication.shared.applicationState == .background {
      beginTask()
    }
  }

  func teardown() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers = []
    pending = false
    onExpired = nil
    endTask()
  }

  func setPending(_ active: Bool) {
    pending = active
    if !active {
      endTask()
      return
    }
    if UIApplication.shared.applicationState == .background {
      beginTask()
    }
  }

  private func enterBackground() {
    guard pending else { return }
    beginTask()
  }

  private func beginTask() {
    guard task == .invalid else { return }
    task = UIApplication.shared.beginBackgroundTask(withName: "OpenBotBackgroundSend") { [weak self] in
      self?.handleExpiration()
    }
    if task == .invalid {
      onExpired?()
    }
  }

  private func handleExpiration() {
    if Thread.isMainThread {
      endTask()
      onExpired?()
    } else {
      DispatchQueue.main.async { [weak self] in
        self?.endTask()
        self?.onExpired?()
      }
    }
  }

  private func endTask() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}

public class BackgroundSendModule: Module {
  private let monitor = BackgroundSendMonitor()

  public func definition() -> ModuleDefinition {
    Name("OpenBotBackgroundSend")

    Events("onExpired")

    OnCreate { [weak self] in
      guard let self else { return }
      let monitor = self.monitor
      let setup = {
        monitor.onExpired = { [weak self] in self?.sendEvent("onExpired", [:]) }
        monitor.observe()
      }
      if Thread.isMainThread {
        setup()
      } else {
        DispatchQueue.main.async(execute: setup)
      }
    }

    OnDestroy {
      let monitor = self.monitor
      if Thread.isMainThread {
        monitor.teardown()
      } else {
        DispatchQueue.main.async { monitor.teardown() }
      }
    }

    /// Tells iOS whether any message or attachment is waiting or uploading in the outbox.
    AsyncFunction("setPending") { (active: Bool) in
      self.monitor.setPending(active)
    }
    .runOnQueue(.main)
  }
}
