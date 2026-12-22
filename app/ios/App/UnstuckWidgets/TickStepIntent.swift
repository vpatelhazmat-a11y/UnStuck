import AppIntents
import WidgetKit

/// The tick button on the widgets (iOS 17 and later).
@available(iOS 17.0, *)
struct TickStepIntent: AppIntent {
    static let title: LocalizedStringResource = "Tick off a step"
    /// Only for the widgets' own button; Shortcuts offers "Tick off my step" instead.
    static let isDiscoverable = false

    @Parameter(title: "Task")
    var task: String

    @Parameter(title: "Step")
    var step: String

    init() {}

    init(task: String, step: String) {
        self.task = task
        self.step = step
    }

    func perform() async throws -> some IntentResult {
        Inbox.tick(task: task, step: step)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
