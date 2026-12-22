import AppIntents
import Foundation
import UserNotifications

/// The scroll check on iPhone: 20 minutes after a scrolling app opens, one line
/// from Pip with the next small step, unless the app was closed first.
///
/// iOS doesn't tell apps what else is on screen, so the person connects it
/// themselves with a Shortcuts automation: "When Instagram is opened, run Scroll
/// check". Lilypip learns only that the automation ran, not which app it was.
enum ScrollCheck {
    static let id = "3200"
    static let delay: TimeInterval = 20 * 60
    static let maxADay = 2
    private static let key = "scroll.v1"

    /// Times this day's checks were due, so there are never more than two.
    private static func recent(_ now: Date) -> [Double] {
        let store = UserDefaults(suiteName: WidgetData.appGroup)
        let day = Calendar.current.startOfDay(for: now).timeIntervalSince1970
        return (store?.array(forKey: key) as? [Double] ?? []).filter { $0 >= day }
    }

    private static func save(_ times: [Double]) {
        UserDefaults(suiteName: WidgetData.appGroup)?.set(times, forKey: key)
    }

    static func opened(now: Date = Date()) async {
        // One that hasn't fired yet is replaced, so moving between feeds doesn't use up the day.
        let fired = recent(now).filter { $0 <= now.timeIntervalSince1970 }
        guard fired.count < maxADay else { return }
        let at = now.addingTimeInterval(delay)
        let content = UNMutableNotificationContent()
        let hour = Calendar.current.component(.hour, from: at)
        let data = WidgetData.load()
        let task = data?.focus ?? data?.now.first
        if hour >= 22 || hour < 6 {
            content.title = "It’s getting late"
            content.body = "The stones can wait until morning. Sleep is a good next step."
            content.userInfo = ["cap_extra": ["open": "home"]]
        } else {
            content.title = "Still scrolling?"
            content.body = task?.next.map { "No harm done. One tiny stone: \($0)" } ?? "No harm done. Fancy one tiny stone before the next video?"
            content.userInfo = ["cap_extra": ["open": "nudge", "kind": "step", "task": task?.id ?? ""]]
            content.categoryIdentifier = task?.next == nil ? "" : "nudge-step"
        }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        save(fired + [at.timeIntervalSince1970])
    }

    static func closed(now: Date = Date()) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [id])
        center.removeDeliveredNotifications(withIdentifiers: [id])
        save(recent(now).filter { $0 <= now.timeIntervalSince1970 })
    }
}

@available(iOS 16.0, *)
enum ScrollMoment: String, AppEnum {
    case opened
    case closed

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Moment"
    static let caseDisplayRepresentations: [ScrollMoment: DisplayRepresentation] = [
        .opened: "I opened a scrolling app",
        .closed: "I closed it",
    ]
}

@available(iOS 16.0, *)
struct ScrollCheckIntent: AppIntent {
    static let title: LocalizedStringResource = "Scroll check"
    static let description = IntentDescription("For an automation: 20 minutes after a scrolling app opens, Pip offers one small step. Twice a day at most.")

    @Parameter(title: "When", default: .opened)
    var moment: ScrollMoment

    static var parameterSummary: some ParameterSummary {
        Summary("Scroll check when \(\.$moment)")
    }

    func perform() async throws -> some IntentResult {
        switch moment {
        case .opened: await ScrollCheck.opened()
        case .closed: ScrollCheck.closed()
        }
        return .result()
    }
}
