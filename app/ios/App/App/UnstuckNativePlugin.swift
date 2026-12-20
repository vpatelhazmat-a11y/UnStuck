import Capacitor
import Foundation
import WidgetKit

/// The app's own small native plugin (JS name "UnstuckNative", see app/src/native.ts).
///
/// On iPhone it only hands the widget snapshot to the UnstuckWidgets extension
/// through the shared App Group. The Lock Screen timer is a Live Activity started
/// by capacitor-live-activity, so `showTimer` and `hideTimer` are Android-only and
/// resolve without doing anything here.
@objc(UnstuckNativePlugin)
public class UnstuckNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UnstuckNativePlugin"
    public let jsName = "UnstuckNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setWidgetData", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showTimer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hideTimer", returnType: CAPPluginReturnPromise),
    ]

    /// Must match the App Group in App.entitlements and UnstuckWidgets.entitlements.
    static let appGroup = "group.app.unstuck.tasks"
    static let key = "widget.v1"
    /// A snapshot is a few hundred bytes; refuse anything absurd rather than bloat shared storage.
    static let maxBytes = 16 * 1024

    @objc func setWidgetData(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), json.utf8.count <= Self.maxBytes else {
            call.reject("Bad widget data")
            return
        }
        guard let defaults = UserDefaults(suiteName: Self.appGroup) else {
            // App Group missing (for example an unsigned simulator build): widgets just stay empty.
            call.resolve()
            return
        }
        defaults.set(json, forKey: Self.key)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func showTimer(_ call: CAPPluginCall) { call.resolve() }
    @objc func hideTimer(_ call: CAPPluginCall) { call.resolve() }
}
