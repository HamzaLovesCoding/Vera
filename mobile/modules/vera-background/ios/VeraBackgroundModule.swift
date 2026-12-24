import ExpoModulesCore
import UIKit

public class VeraBackgroundModule: Module {
  // Long enough for the slowest text (loading contacts, five seconds to cancel, sending) and no longer.
  private static let seconds: TimeInterval = 28
  // iOS gives its warning about 5 seconds before time runs out. A request made after that is never warned, and
  // iOS closes the app for still holding it (seen in the simulator).
  private static let warning: TimeInterval = 5
  // Only touched on the main queue.
  private var task = UIBackgroundTaskIdentifier.invalid
  private var timer: Timer?

  public func definition() -> ModuleDefinition {
    Name("VeraBackground")

    AsyncFunction("stayAwake") {
      let allowed = min(Self.seconds, UIApplication.shared.backgroundTimeRemaining - Self.warning)
      guard allowed > 1 else { return }
      let previous = self.task
      self.task = UIApplication.shared.beginBackgroundTask(withName: "Vera alert") { [weak self] in
        self?.finish()
      }
      // Ended after the new one starts, so there's no gap for iOS to pause the app in.
      if previous != .invalid { UIApplication.shared.endBackgroundTask(previous) }
      self.timer?.invalidate()
      self.timer = Timer.scheduledTimer(withTimeInterval: allowed, repeats: false) { [weak self] _ in
        self?.finish()
      }
    }.runOnQueue(.main)
  }

  private func finish() {
    timer?.invalidate()
    timer = nil
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
