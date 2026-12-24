import ExpoModulesCore
import UserNotifications

/// iOS only reports the tap that launched the app if the delegate is set while launching, which is before JS runs.
public class VeraRemindersAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = ReminderTaps.shared
    return true
  }
}

final class ReminderTaps: NSObject, UNUserNotificationCenterDelegate {
  static let shared = ReminderTaps()
  private let lock = NSLock()
  private var opened = false
  var onOpen: (() -> Void)?

  func take() -> Bool {
    lock.withLock {
      defer { opened = false }
      return opened
    }
  }

  // Without this, iOS stays silent when a reminder is due while Vera is open.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    done([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    lock.withLock { opened = true }
    onOpen?()
    done()
  }
}
