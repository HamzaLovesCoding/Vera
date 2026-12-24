import ExpoModulesCore
import UIKit

/// Apple's own compact time picker, which follows the phone's 12- or 24-hour setting.
class TimePickerView: ExpoView {
  let onPick = EventDispatcher()
  private let picker = UIDatePicker()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picker.datePickerMode = .time
    picker.preferredDatePickerStyle = .compact
    picker.contentHorizontalAlignment = .trailing
    picker.addTarget(self, action: #selector(picked), for: .valueChanged)
    addSubview(picker)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }

  func setMinutes(_ minutes: Int) {
    let calendar = Calendar.current
    guard let date = calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date()) else { return }
    if picker.date != date { picker.date = date }
  }

  func setLabel(_ label: String) {
    picker.accessibilityLabel = label
  }

  func setTint(_ color: UIColor?) {
    picker.tintColor = color
  }

  @objc private func picked() {
    let parts = Calendar.current.dateComponents([.hour, .minute], from: picker.date)
    onPick(["minutes": (parts.hour ?? 0) * 60 + (parts.minute ?? 0)])
  }
}
