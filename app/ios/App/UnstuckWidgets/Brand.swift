import SwiftUI
import WidgetKit

/// Colours and small helpers shared by the widgets and the Lock Screen timer.
/// Values match app/src/styles.css (light theme), so the widgets look like the app.
enum Brand {
    static let cobalt = Color(red: 0x2F / 255, green: 0x45 / 255, blue: 0xFF / 255)
    static let lemon = Color(red: 0xF4 / 255, green: 0xCB / 255, blue: 0x45 / 255)
    static let paper = Color(red: 0xF3 / 255, green: 0xEF / 255, blue: 0xE7 / 255)
    static let ink = Color(red: 0x14 / 255, green: 0x11 / 255, blue: 0x0F / 255)

    static func url(_ path: String) -> URL { URL(string: "unstuck://\(path)")! }

    static func taskURL(_ id: String?) -> URL {
        guard let id, let safe = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return url("add") }
        return url("task/\(safe)")
    }

    /// "4:05" for a number of seconds.
    static func clock(_ seconds: Int) -> String {
        let s = max(0, seconds)
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}

extension View {
    /// The widget background on iOS 17+ (required there), and a plain background before.
    @ViewBuilder func widgetBackground(_ color: Color) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            containerBackground(color, for: .widget)
        } else {
            background(color)
        }
    }
}
