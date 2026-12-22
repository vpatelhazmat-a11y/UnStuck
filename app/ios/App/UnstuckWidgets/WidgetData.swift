import Foundation

/// The snapshot the app writes for its widgets. Mirrors `WidgetData` in app/src/native.ts.
struct WidgetData: Codable {
    struct Task: Codable, Hashable {
        let id: String
        let title: String
        let next: String?
        let done: Int
        let total: Int
        /// The few steps after `next`. Missing in snapshots from older versions.
        var rest: [String]? = nil

        /// The task with `next` ticked, or nil when `step` is no longer the next one.
        func ticking(_ step: String) -> Task? {
            guard let next, next == step else { return nil }
            let after = rest ?? []
            return Task(id: id, title: title, next: after.first, done: min(done + 1, total), total: total, rest: Array(after.dropFirst()))
        }

        /// Steps are left, but the snapshot ran out of their names. The app knows them.
        var hasMore: Bool { next == nil && done < total }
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
        /// From start to end. Never backwards, which would crash the widget, whatever the snapshot says.
        var span: ClosedRange<Date> { endDate.addingTimeInterval(-Double(max(0, total)))...endDate }
    }

    let v: Int
    let updated: Double
    let focus: Task?
    let now: [Task]
    let nowCount: Int
    let timer: Timer?

    /// The task to show when there's room for one.
    var current: Task? { focus ?? now.first }

    /// Must match the App Group in App.entitlements and UnstuckWidgets.entitlements.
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

    /// The snapshot with one step ticked wherever that task appears, or nil when nothing matched.
    func ticking(task id: String, step: String) -> WidgetData? {
        var hit = false
        func move(_ t: Task) -> Task {
            guard t.id == id, let ticked = t.ticking(step) else { return t }
            hit = true
            return ticked
        }
        let newFocus = focus.map(move)
        let newNow = now.map(move)
        guard hit else { return nil }
        return WidgetData(v: v, updated: updated, focus: newFocus, now: newNow, nowCount: nowCount, timer: timer)
    }

    func save() {
        guard let data = try? JSONEncoder().encode(self), let json = String(data: data, encoding: .utf8) else { return }
        UserDefaults(suiteName: Self.appGroup)?.set(json, forKey: Self.key)
    }

    /// What the widget gallery shows before the app has run.
    static let preview = WidgetData(
        v: 1, updated: 0,
        focus: Task(id: "preview", title: "Do the taxes", next: "Find last year’s return", done: 3, total: 7),
        now: [
            Task(id: "preview", title: "Do the taxes", next: "Find last year’s return", done: 3, total: 7),
            Task(id: "p2", title: "Reply to Sam", next: nil, done: 0, total: 0),
            Task(id: "p3", title: "Book the dentist", next: "Find the number", done: 0, total: 3),
        ],
        nowCount: 4,
        timer: nil
    )
}
