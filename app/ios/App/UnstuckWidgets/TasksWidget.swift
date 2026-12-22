import SwiftUI
import WidgetKit

// MARK: - Timeline

struct TasksEntry: TimelineEntry {
    let date: Date
    let data: WidgetData?
    /// True when the timer in `data` has already run out at `date`.
    let timerOver: Bool
}

struct TasksProvider: TimelineProvider {
    func placeholder(in context: Context) -> TasksEntry {
        TasksEntry(date: Date(), data: .preview, timerOver: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (TasksEntry) -> Void) {
        let data = context.isPreview ? (WidgetData.load() ?? .preview) : WidgetData.load()
        completion(TasksEntry(date: Date(), data: data, timerOver: false))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TasksEntry>) -> Void) {
        let now = Date()
        let data = WidgetData.load()
        var entries = [TasksEntry(date: now, data: data, timerOver: false)]
        // A running timer counts down by itself (Text(timerInterval:)); add one more entry
        // for the moment it ends so the widget stops showing a countdown at 0:00.
        if let t = data?.timer, t.state == "running" {
            if t.endDate > now {
                entries.append(TasksEntry(date: t.endDate, data: data, timerOver: true))
            } else {
                entries = [TasksEntry(date: now, data: data, timerOver: true)]
            }
        }
        // The app reloads the widgets whenever something changes, so no polling is needed.
        completion(Timeline(entries: entries, policy: .never))
    }
}

// MARK: - Pieces

private struct TimerLine: View {
    let timer: WidgetData.Timer
    let over: Bool
    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: over ? "checkmark.circle.fill" : (timer.state == "paused" ? "pause.circle.fill" : "timer"))
            if over {
                Text("Time's up")
            } else if timer.state == "running" {
                Text(timerInterval: Date()...max(Date(), timer.endDate), countsDown: true)
                    .monospacedDigit()
            } else {
                Text("\(Brand.clock(timer.left)) left")
                    .monospacedDigit()
            }
        }
        .font(.caption.weight(.bold))
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Capsule().fill(Brand.lemon))
        .foregroundStyle(Brand.ink)
    }
}

private struct StonesBar: View {
    let done: Int
    let total: Int
    var body: some View {
        let shown = min(total, 8)
        let filled = total > 8 ? Int((Double(done) / Double(total) * 8).rounded(.down)) : done
        HStack(spacing: 4) {
            ForEach(0..<shown, id: \.self) { i in
                Capsule()
                    .fill(i < filled ? Brand.lemon : Color.white.opacity(0.35))
                    .frame(height: 6)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(done) of \(total) stones crossed")
    }
}

/// What to say when there's no next step to show.
private func nextLine(_ task: WidgetData.Task) -> String {
    if let next = task.next { return next }
    if task.total == 0 { return "Break it down" }
    return task.hasMore ? "Open for the next stone" : "All stones crossed"
}

/// Ticks the step right on the widget. iOS 17 and later; before that the widget only opens the app.
private struct TickButton: View {
    let task: WidgetData.Task
    var body: some View {
        if #available(iOSApplicationExtension 17.0, *), let step = task.next {
            Button(intent: TickStepIntent(task: task.id, step: step)) {
                Image(systemName: "checkmark")
                    .font(.subheadline.weight(.heavy))
                    .foregroundStyle(Brand.ink)
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(Brand.lemon))
                    // A 44-point target around the 34-point dot.
                    .padding(5)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Tick off \(step)")
        }
    }
}

private struct EmptyNow: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("lilypip")
                .font(.headline.weight(.heavy))
            Spacer(minLength: 0)
            Text("Nothing in Now.")
                .font(.subheadline.weight(.bold))
            Text("Tap to brain dump.")
                .font(.caption)
                .opacity(0.85)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .foregroundStyle(.white)
    }
}

// MARK: - Next step (small, and Lock Screen)

struct NextStepView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TasksEntry

    private var task: WidgetData.Task? { entry.data?.focus ?? entry.data?.now.first }

    var body: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        default: small
        }
    }

    private var small: some View {
        Group {
            if let task {
                VStack(alignment: .leading, spacing: 6) {
                    Text(task.title)
                        .font(.caption.weight(.heavy))
                        .lineLimit(1)
                        .opacity(0.85)
                    Text(nextLine(task))
                        .font(.headline.weight(.heavy))
                        .lineLimit(3)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    HStack(spacing: 8) {
                        if let t = entry.data?.timer {
                            TimerLine(timer: t, over: entry.timerOver)
                            Spacer(minLength: 0)
                        } else if task.total > 0 {
                            StonesBar(done: task.done, total: task.total)
                        }
                        TickButton(task: task)
                            .padding(-5)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .foregroundStyle(.white)
            } else {
                EmptyNow()
            }
        }
        .widgetBackground(Brand.cobalt)
        .widgetURL(Brand.taskURL(task?.id))
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let task {
                Text(task.title).font(.caption2.weight(.bold)).lineLimit(1)
                Text(nextLine(task))
                    .font(.headline)
                    .lineLimit(2)
                if let t = entry.data?.timer, !entry.timerOver, t.state == "running" {
                    Text(timerInterval: Date()...max(Date(), t.endDate), countsDown: true)
                        .font(.caption2.weight(.bold))
                        .monospacedDigit()
                } else if task.total > 0 {
                    Text("\(task.done) of \(task.total) stones").font(.caption2)
                }
            } else {
                Text("Lilypip").font(.caption2.weight(.bold))
                Text("Nothing in Now").font(.headline)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetBackground(.clear)
        .widgetURL(Brand.taskURL(task?.id))
    }

    private var circular: some View {
        Group {
            if let t = entry.data?.timer, t.state == "running", !entry.timerOver {
                ProgressView(timerInterval: t.startDate...t.endDate, countsDown: true) {
                    Image(systemName: "timer")
                } currentValueLabel: {
                    Image(systemName: "timer")
                }
                .progressViewStyle(.circular)
            } else if let task, task.total > 0 {
                Gauge(value: Double(task.done), in: 0...Double(task.total)) {
                    Image(systemName: "circle.grid.2x1")
                } currentValueLabel: {
                    Text("\(task.done)/\(task.total)").font(.caption2.weight(.bold))
                }
                .gaugeStyle(.accessoryCircularCapacity)
            } else {
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: "plus").font(.title3.weight(.bold))
                }
            }
        }
        .widgetBackground(.clear)
        .widgetURL(entry.data?.timer != nil ? Brand.url("timer") : Brand.taskURL(task?.id))
        .accessibilityLabel(task.map { "\($0.title): \($0.done) of \($0.total) stones" } ?? "Open Lilypip")
    }

    private var inline: some View {
        Group {
            if let t = entry.data?.timer, t.state == "running", !entry.timerOver {
                Text(timerInterval: Date()...max(Date(), t.endDate), countsDown: true)
            } else if let task {
                Text("Next: \(task.next ?? task.title)")
            } else {
                Text("Nothing in Now")
            }
        }
        .widgetBackground(.clear)
        .widgetURL(Brand.taskURL(task?.id))
    }
}

struct NextStepWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextStep", provider: TasksProvider()) { entry in
            NextStepView(entry: entry)
        }
        .configurationDisplayName("Next step")
        .description("The one small thing to do next, and the five-minute timer.")
        .supportedFamilies([.systemSmall, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

// MARK: - Now list (medium)

struct NowListView: View {
    let entry: TasksEntry

    var body: some View {
        let data = entry.data
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Now")
                    .font(.headline.weight(.heavy))
                if let n = data?.nowCount, n > 0 {
                    Text("\(n)")
                        .font(.caption.weight(.heavy))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Brand.lemon))
                        .foregroundStyle(Brand.ink)
                }
                Spacer()
                if let t = data?.timer {
                    Link(destination: Brand.url("timer")) { TimerLine(timer: t, over: entry.timerOver) }
                }
            }
            if let list = data?.now, !list.isEmpty {
                ForEach(list, id: \.id) { task in
                    HStack(spacing: 4) {
                        Link(destination: Brand.taskURL(task.id)) {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Circle().fill(Brand.lemon).frame(width: 8, height: 8)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(task.title).font(.subheadline.weight(.bold)).lineLimit(1)
                                    if let next = task.next {
                                        Text(next).font(.caption).lineLimit(1).opacity(0.85)
                                    }
                                }
                                Spacer(minLength: 4)
                                if task.total > 0 {
                                    Text("\(task.done)/\(task.total)")
                                        .font(.caption.weight(.bold))
                                        .monospacedDigit()
                                        .opacity(0.85)
                                }
                            }
                        }
                        TickButton(task: task)
                            .padding(.vertical, -6)
                    }
                }
                Spacer(minLength: 0)
            } else {
                Spacer(minLength: 0)
                Link(destination: Brand.url("add")) {
                    Text("Nothing in Now. Tap to brain dump.")
                        .font(.subheadline.weight(.bold))
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(.white)
        .widgetBackground(Brand.cobalt)
        .widgetURL(Brand.url("add"))
    }
}

struct NowListWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NowList", provider: TasksProvider()) { entry in
            NowListView(entry: entry)
        }
        .configurationDisplayName("Now")
        .description("Your Now pile, with the next step of each task.")
        .supportedFamilies([.systemMedium])
    }
}
