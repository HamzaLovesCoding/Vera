import ExpoModulesCore
import UserNotifications

struct Reminder: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var body: String = ""
  @Field var hour: Int = 0
  @Field var minute: Int = 0
  /// 1 = Sunday, as in DateComponents. Missing means every day.
  @Field var weekday: Int?
}

public class VeraRemindersModule: Module {
  // Only touch our own notifications, in case the app ever has other kinds.
  private static let prefix = "vera.reminder."

  public func definition() -> ModuleDefinition {
    Name("VeraReminders")

    Events("onOpen")

    OnStartObserving { [weak self] in
      ReminderTaps.shared.onOpen = { self?.sendEvent("onOpen") }
    }
    OnStopObserving {
      ReminderTaps.shared.onOpen = nil
    }

    AsyncFunction("getPermission") { (promise: Promise) in
      UNUserNotificationCenter.current().getNotificationSettings { settings in
        switch settings.authorizationStatus {
        case .notDetermined: promise.resolve("undetermined")
        case .denied: promise.resolve("denied")
        default: promise.resolve("granted")
        }
      }
    }

    AsyncFunction("requestPermission") { (promise: Promise) in
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
        promise.resolve(granted)
      }
    }

    /// Replaces every reminder with this list. New ones go in before old ones come out, so a
    /// failure part way can't leave someone with fewer reminders than they had.
    AsyncFunction("replaceAll") { (reminders: [Reminder], promise: Promise) in
      let center = UNUserNotificationCenter.current()
      let group = DispatchGroup()
      let lock = NSLock()
      var failure: Error?

      for r in reminders {
        let content = UNMutableNotificationContent()
        content.title = r.title
        content.body = r.body
        content.sound = .default
        var when = DateComponents()
        when.hour = r.hour
        when.minute = r.minute
        when.weekday = r.weekday
        let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: true)
        group.enter()
        center.add(UNNotificationRequest(identifier: Self.prefix + r.id, content: content, trigger: trigger)) { error in
          if let error { lock.withLock { failure = error } }
          group.leave()
        }
      }

      group.notify(queue: .global()) {
        if let failure { return promise.reject(failure) }
        let keep = Set(reminders.map { Self.prefix + $0.id })
        center.getPendingNotificationRequests { pending in
          let old = pending.map(\.identifier).filter { $0.hasPrefix(Self.prefix) && !keep.contains($0) }
          center.removePendingNotificationRequests(withIdentifiers: old)
          promise.resolve(reminders.count)
        }
      }
    }

    /// True once after a reminder was tapped, for taps that started the app before JS was listening.
    Function("takeOpened") { () -> Bool in
      ReminderTaps.shared.take()
    }

    View(TimePickerView.self) {
      Events("onPick")
      Prop("minutes") { (view, minutes: Int) in view.setMinutes(minutes) }
      Prop("label") { (view, label: String) in view.setLabel(label) }
      Prop("tint") { (view, tint: UIColor?) in view.setTint(tint) }
    }
  }
}
