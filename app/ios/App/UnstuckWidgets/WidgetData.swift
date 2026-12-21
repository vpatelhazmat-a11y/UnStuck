import Foundation

/// The snapshot the app writes for its widgets. Mirrors `WidgetData` in app/src/native.ts.
struct WidgetData: Codable {
    struct Task: Codable, Hashable {
        let id: String
        let title: String
        let next: String?
        let done: Int
        let total: Int
    }

    struct Timer: Codable, Hashable {
        /// "running", "paused" or "done".
        let state: String
        /// When it ends, in ms since 1970 (running).
        let endsAt: Double
        /// Seconds left (paused).
        let left: Int
        let total: Int

        var endDate: Date { Date(timeIntervalSince1970: endsAt / 1000) }
        var startDate: Date { endDate.addingTimeInterval(-Double(total)) }
    }

    let v: Int
    let updated: Double
    let focus: Task?
    let now: [Task]
    let nowCount: Int
    let timer: Timer?

    static let appGroup = "group.app.unstuck.tasks"
    static let key = "widget.v1"

    /// The latest snapshot, or nil when the app hasn't written one (new install, or sample tasks only).
    static func load() -> WidgetData? {
        guard let json = UserDefaults(suiteName: appGroup)?.string(forKey: key),
              let data = json.data(using: .utf8),
              let decoded = try? JSONDecoder().decode(WidgetData.self, from: data),
              decoded.v == 1
        else { return nil }
        return decoded
    }

    /// What the widget gallery shows before the app has run.
    static let preview = WidgetData(
        v: 1, updated: 0,
        focus: Task(id: "preview", title: "Do the taxes", next: "Find last year's return", done: 3, total: 7),
        now: [
            Task(id: "preview", title: "Do the taxes", next: "Find last year's return", done: 3, total: 7),
            Task(id: "p2", title: "Reply to Sam", next: nil, done: 0, total: 0),
            Task(id: "p3", title: "Book the dentist", next: "Find the number", done: 0, total: 3),
        ],
        nowCount: 4,
        timer: nil
    )
}
