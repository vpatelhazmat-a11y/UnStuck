import AppIntents
import WidgetKit

// Siri, Shortcuts and Spotlight. The app's code runs in a web view that isn't
// loaded here, so these read the widget snapshot and leave notes in the inbox.

@available(iOS 16.0, *)
struct AddThoughtIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a thought"
    static let description = IntentDescription("Drops a thought in your Lilypip piles without opening the app.")

    @Parameter(title: "Thought", requestValueDialog: "What’s on your mind?")
    var text: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let thought = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !thought.isEmpty else { return .result(dialog: "Nothing to add. That’s fine too.") }
        Inbox.add(["op": "add", "text": String(thought.prefix(1000))])
        return .result(dialog: "Got it. It’s in your piles, so you can stop holding it.")
    }
}

@available(iOS 16.0, *)
struct NextStepIntent: AppIntent {
    static let title: LocalizedStringResource = "What’s my next step"
    static let description = IntentDescription("Says the one small thing to do next.")
    /// Tasks can be private, so not from a locked phone.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let data = WidgetData.load()
        guard let task = data?.focus ?? data?.now.first else {
            return .result(dialog: "Nothing in Now. Tell me what’s on your mind and I’ll keep it.")
        }
        guard let next = task.next else {
            return .result(dialog: task.hasMore ? "Open Lilypip for the next stone of \(task.title)." : "\(task.title). Open Lilypip and Pip will break it down.")
        }
        return .result(dialog: "\(next). That’s the next stone for \(task.title).")
    }
}

@available(iOS 16.0, *)
struct TickNextIntent: AppIntent {
    static let title: LocalizedStringResource = "Tick off my step"
    static let description = IntentDescription("Ticks the step you’re on.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let data = WidgetData.load()
        guard let task = data?.focus ?? data?.now.first, let step = task.next, let after = Inbox.tick(task: task.id, step: step) else {
            return .result(dialog: "There’s no step to tick right now.")
        }
        WidgetCenter.shared.reloadAllTimelines()
        if let next = after.next { return .result(dialog: "Done. Next: \(next).") }
        return .result(dialog: after.hasMore ? "Done. Open Lilypip for the next stone." : "Done. That was the last stone. You made it across.")
    }
}

@available(iOS 16.0, *)
struct StartFiveIntent: AppIntent {
    static let title: LocalizedStringResource = "Start five minutes"
    static let description = IntentDescription("Opens Lilypip and starts the five-minute timer.")
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult {
        Inbox.add(["op": "start"])
        return .result()
    }
}

/// Ready-made phrases for Siri and Spotlight. Every phrase must name the app.
@available(iOS 16.4, *)
struct LilypipShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddThoughtIntent(),
            phrases: ["Add to \(.applicationName)", "Add a thought to \(.applicationName)", "Tell \(.applicationName) something"],
            shortTitle: "Add a thought",
            systemImageName: "square.and.pencil"
        )
        AppShortcut(
            intent: NextStepIntent(),
            phrases: ["What’s next in \(.applicationName)", "What’s my next step in \(.applicationName)"],
            shortTitle: "Next step",
            systemImageName: "arrow.right.circle"
        )
        AppShortcut(
            intent: TickNextIntent(),
            phrases: ["Tick off my \(.applicationName) step", "I did my \(.applicationName) step"],
            shortTitle: "Tick my step",
            systemImageName: "checkmark.circle"
        )
        AppShortcut(
            intent: StartFiveIntent(),
            phrases: ["Start five minutes in \(.applicationName)", "Start \(.applicationName)"],
            shortTitle: "Five minutes",
            systemImageName: "timer"
        )
    }
}
