import Foundation
import UserNotifications
import WidgetKit

/// Handles the notification buttons that shouldn't open the app: Tick it off,
/// Tonight and Not now.
///
/// iOS starts the app in the background for these, usually without its web view,
/// so they're done here and the app reads the note later. Everything else goes to
/// Capacitor, which makes itself the delegate when the web view loads; until then
/// a tap is held, so opening the app from a notification isn't lost.
final class NotificationActions: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationActions()

    /// The id app/src/nudge.ts uses for a nudge put off until tonight (SNOOZE_ID).
    static let snoozeId = "3100"
    private static let evening = 19

    private weak var capacitor: UNUserNotificationCenterDelegate?
    private var held: UNNotificationResponse?

    /// Call before launch finishes, or iOS drops the button press that started the app.
    func install() {
        UNUserNotificationCenter.current().delegate = self
    }

    /// Call once Capacitor's bridge exists.
    func wrapCapacitor() {
        let center = UNUserNotificationCenter.current()
        if let current = center.delegate, current !== self { capacitor = current }
        center.delegate = self
        if let response = held {
            held = nil
            capacitor?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: {})
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        guard let capacitor, capacitor.responds(to: #selector(userNotificationCenter(_:willPresent:withCompletionHandler:))) else {
            completionHandler([.banner, .list, .sound])
            return
        }
        capacitor.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if handle(response, center) {
            completionHandler()
        } else if let capacitor {
            capacitor.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler)
        } else {
            held = response
            completionHandler()
        }
    }

    /// True when the button was dealt with here.
    private func handle(_ response: UNNotificationResponse, _ center: UNUserNotificationCenter) -> Bool {
        let content = response.notification.request.content
        // The notifications plugin keeps our `extra` under this key.
        guard let extra = content.userInfo["cap_extra"] as? [String: Any], let open = extra["open"] as? String else { return false }
        let task = extra["task"] as? String ?? ""
        let nid = (extra["nid"] as? NSNumber)?.intValue ?? 0
        switch (open, response.actionIdentifier) {
        case ("timer", "done"):
            if let step = extra["step"] as? String, !step.isEmpty, !task.isEmpty {
                // Not on a widget right now? Leave the note anyway; the app checks it.
                if Inbox.tick(task: task, step: step) == nil { Inbox.add(["op": "tick", "task": task, "step": step]) }
                WidgetCenter.shared.reloadAllTimelines()
            }
            return true
        case ("nudge", "later"):
            Inbox.add(["op": "later", "nid": nid, "task": task])
            return true
        case ("nudge", "tonight"):
            snooze(content, extra: extra, center)
            Inbox.add(["op": "tonight", "nid": nid, "task": task])
            return true
        case ("pro", "later"):
            return true
        default:
            return false
        }
    }

    /// The same words again at 7 this evening, unless it's nearly that already.
    private func snooze(_ content: UNNotificationContent, extra: [String: Any], _ center: UNUserNotificationCenter) {
        let now = Date()
        let calendar = Calendar.current
        guard let at = calendar.date(bySettingHour: Self.evening, minute: 0, second: 0, of: now),
              at.timeIntervalSince(now) >= 30 * 60,
              let again = content.mutableCopy() as? UNMutableNotificationContent
        else { return }
        again.body = content.body.replacingOccurrences(of: "\\btoday\\b", with: "tonight", options: .regularExpression)
        again.categoryIdentifier = "nudge-step"
        var extra = extra
        extra["nid"] = nil
        extra["kind"] = "step"
        again.userInfo["cap_extra"] = extra
        let when = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: at)
        center.add(UNNotificationRequest(identifier: Self.snoozeId, content: again, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
    }
}
