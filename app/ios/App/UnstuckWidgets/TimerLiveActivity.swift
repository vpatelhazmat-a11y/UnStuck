import ActivityKit
import SwiftUI
import WidgetKit

/// The five-minute timer on the Lock Screen and in the Dynamic Island.
///
/// Started and updated by the app through capacitor-live-activity, which uses
/// `GenericAttributes` with string values. The keys are set in app/src/native.ts:
/// state ("running" | "paused" | "done"), endsAt and startedAt (ms since 1970),
/// left and total (seconds), task and step.
@available(iOS 16.2, *)
struct TimerState {
    let state: String
    let end: Date
    let start: Date
    let left: Int
    let task: String
    let step: String

    init(_ v: [String: String]) {
        state = v["state"] ?? "running"
        let endMs = Double(v["endsAt"] ?? "") ?? 0
        let startMs = Double(v["startedAt"] ?? "") ?? (endMs - 300_000)
        end = Date(timeIntervalSince1970: endMs / 1000)
        start = Date(timeIntervalSince1970: min(startMs, endMs) / 1000)
        left = Int(v["left"] ?? "") ?? 0
        task = v["task"] ?? ""
        step = v["step"] ?? ""
    }

    var running: Bool { state == "running" && end > Date() }
    var headline: String {
        switch state {
        case "done": return "Five minutes done"
        case "paused": return "Paused"
        default: return step.isEmpty ? (task.isEmpty ? "Five minutes" : task) : step
        }
    }
    var subline: String {
        switch state {
        case "done": return "Tick it off, or keep going. Both count."
        case "paused": return task.isEmpty ? "Pick it back up when you can." : "\(task) · pick it back up when you can"
        default: return step.isEmpty ? "Just start. Stopping after is fine." : task
        }
    }
}

@available(iOS 16.2, *)
private struct Countdown: View {
    let s: TimerState
    var body: some View {
        if s.running {
            Text(timerInterval: Date()...s.end, countsDown: true)
                .monospacedDigit()
        } else if s.state == "paused" {
            Text(Brand.clock(s.left)).monospacedDigit()
        } else {
            Image(systemName: "checkmark")
        }
    }
}

@available(iOS 16.2, *)
struct TimerLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GenericAttributes.self) { context in
            let s = TimerState(context.state.values)
            HStack(spacing: 14) {
                ZStack {
                    Circle().fill(Brand.lemon)
                    Countdown(s: s)
                        .font(.system(size: 17, weight: .heavy))
                        .foregroundStyle(Brand.ink)
                        .minimumScaleFactor(0.6)
                        .padding(6)
                }
                .frame(width: 64, height: 64)
                VStack(alignment: .leading, spacing: 3) {
                    Text(s.headline)
                        .font(.headline.weight(.heavy))
                        .lineLimit(2)
                    Text(s.subline)
                        .font(.subheadline)
                        .lineLimit(1)
                        .opacity(0.85)
                    if s.running {
                        ProgressView(timerInterval: s.start...s.end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                            .tint(Brand.lemon)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .foregroundStyle(.white)
            .activityBackgroundTint(Brand.cobalt)
            .activitySystemActionForegroundColor(.white)
            .widgetURL(Brand.url("timer"))
        } dynamicIsland: { context in
            let s = TimerState(context.state.values)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: s.state == "paused" ? "pause.circle.fill" : "sun.max.fill")
                        .font(.title2)
                        .foregroundStyle(Brand.lemon)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Countdown(s: s)
                        .font(.title2.weight(.heavy))
                        .foregroundStyle(Brand.lemon)
                        .frame(maxWidth: 80, alignment: .trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.headline).font(.headline).lineLimit(1)
                        Text(s.subline).font(.caption).lineLimit(1).opacity(0.8)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Image(systemName: s.state == "paused" ? "pause.fill" : "sun.max.fill")
                    .foregroundStyle(Brand.lemon)
            } compactTrailing: {
                Countdown(s: s)
                    .foregroundStyle(Brand.lemon)
                    .frame(maxWidth: 44)
            } minimal: {
                Image(systemName: "sun.max.fill").foregroundStyle(Brand.lemon)
            }
            .widgetURL(Brand.url("timer"))
            .keylineTint(Brand.lemon)
        }
    }
}
