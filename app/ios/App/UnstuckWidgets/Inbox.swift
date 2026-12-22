import Foundation

/// Notes for the app about things done outside it: a step ticked on a widget, a
/// thought given to Siri, a notification button. The app reads and empties the
/// queue when it next runs (app/src/inbox.ts).
///
/// Each note has its own key in the shared App Group, so the app and the widget
/// extension, which are separate processes, never overwrite each other's notes.
enum Inbox {
    static let prefix = "inbox.v1."
    static let maxNotes = 50
    static let maxBytes = 16 * 1024

    /// Posted in the app's own process, so a running app catches up at once.
    static let changed = Notification.Name("app.unstuck.tasks.inbox")

    /// False when the note could not be kept, so nobody is told that it was.
    @discardableResult
    static func add(_ note: [String: Any], to store: UserDefaults? = UserDefaults(suiteName: WidgetData.appGroup), at date: Date = Date()) -> Bool {
        guard let store, keys(store).count < maxNotes else { return false }
        let ms = (date.timeIntervalSince1970 * 1000).rounded()
        var note = note
        note["at"] = ms
        guard let data = try? JSONSerialization.data(withJSONObject: note), data.count <= maxBytes,
              let json = String(data: data, encoding: .utf8)
        else { return false }
        // Zero-padded time first, so sorting the keys sorts the notes.
        store.set(json, forKey: prefix + String(format: "%015.0f", ms) + "." + UUID().uuidString)
        NotificationCenter.default.post(name: changed, object: nil)
        return true
    }

    /// Every note, oldest first. Reading empties the queue.
    static func take(from store: UserDefaults? = UserDefaults(suiteName: WidgetData.appGroup)) -> [[String: Any]] {
        guard let store else { return [] }
        return keys(store).compactMap { key in
            let json = store.string(forKey: key)
            store.removeObject(forKey: key)
            guard let data = json?.data(using: .utf8) else { return nil }
            return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
    }

    private static func keys(_ store: UserDefaults) -> [String] {
        store.dictionaryRepresentation().keys.filter { $0.hasPrefix(prefix) }.sorted()
    }

    /// Tick a step without the app: leave the note, and move the widgets on right away.
    /// Returns the task as it now stands, or nil when that step was already ticked or the note couldn't be kept.
    @discardableResult
    static func tick(task id: String, step: String) -> WidgetData.Task? {
        guard let next = WidgetData.load()?.ticking(task: id, step: step),
              add(["op": "tick", "task": id, "step": step])
        else { return nil }
        next.save()
        return next.focus?.id == id ? next.focus : next.now.first { $0.id == id }
    }
}
