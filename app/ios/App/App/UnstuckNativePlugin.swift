import AuthenticationServices
import Capacitor
import Foundation
import Security
import StoreKit
import UIKit
import UserNotifications
import WidgetKit

/// The app's own small native plugin (JS name "UnstuckNative", see app/src/native.ts).
///
/// On iPhone it only hands the widget snapshot to the UnstuckWidgets extension
/// through the shared App Group. The Lock Screen timer is a Live Activity started
/// by capacitor-live-activity, so `showTimer` and `hideTimer` are Android-only and
/// resolve without doing anything here.
///
/// It also does the optional Sign in with Apple, and keeps the backup's recovery
/// code in the person's iCloud Keychain (a synchronizable keychain item), so a new
/// iPhone signed in to the same Apple ID can open the backup. Our server never sees it.
@objc(UnstuckNativePlugin)
public class UnstuckNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UnstuckNativePlugin"
    public let jsName = "UnstuckNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setWidgetData", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeInbox", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelSnooze", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showTimer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hideTimer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithGoogle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSyncedSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSyncedSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSyncedSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "quietNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notificationStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareImage", returnType: CAPPluginReturnPromise),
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

    // MARK: Things done outside the app

    private var inboxWatch: NSObjectProtocol?

    override public func load() {
        inboxWatch = NotificationCenter.default.addObserver(forName: Inbox.changed, object: nil, queue: .main) { [weak self] _ in
            self?.notifyListeners("inbox", data: [:])
        }
    }

    deinit {
        if let inboxWatch { NotificationCenter.default.removeObserver(inboxWatch) }
    }

    /// Notes from widgets, Siri and notification buttons. Reading them empties the queue.
    @objc func takeInbox(_ call: CAPPluginCall) {
        call.resolve(["ops": Inbox.take()])
    }

    /// Only Android keeps its own snooze; here it's an ordinary pending notification.
    @objc func cancelSnooze(_ call: CAPPluginCall) { call.resolve() }

    // MARK: Notifications

    /// Apple's provisional permission: Pip's nudges arrive quietly in Notification
    /// Center with Keep and Turn Off buttons, and no prompt. Only asked when the
    /// person has never answered; full permission is asked later, in context.
    @objc func quietNotifications(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else {
                call.resolve(["ok": settings.authorizationStatus != .denied])
                return
            }
            center.requestAuthorization(options: [.alert, .sound, .badge, .provisional]) { granted, _ in
                call.resolve(["ok": granted])
            }
        }
    }

    @objc func notificationStatus(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let s: String
            switch settings.authorizationStatus {
            case .authorized: s = "full"
            case .provisional, .ephemeral: s = "quiet"
            case .denied: s = "denied"
            default: s = "prompt"
            }
            call.resolve(["status": s])
        }
    }

    /// Apple's own rating box. iOS decides whether it appears, three times a year at most.
    @objc func requestReview(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let scene = self.bridge?.webView?.window?.windowScene else {
                call.resolve(["ok": false])
                return
            }
            SKStoreReviewController.requestReview(in: scene)
            call.resolve(["ok": true])
        }
    }

    /// Opens the share sheet with a picture the app drew. Nothing is uploaded by us.
    @objc func shareImage(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"), base64.utf8.count <= 8 * 1024 * 1024,
            let data = Data(base64Encoded: base64), let image = UIImage(data: data)
        else {
            call.reject("Bad image")
            return
        }
        let text = String((call.getString("text") ?? "").prefix(300))
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else {
                call.reject("No screen to share from")
                return
            }
            let items: [Any] = text.isEmpty ? [image] : [image, text]
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            // iPad shows the sheet as a popover and needs something to point at.
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = host.view
                pop.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                pop.permittedArrowDirections = []
            }
            sheet.completionWithItemsHandler = { _, completed, _, _ in call.resolve(["done": completed]) }
            host.present(sheet, animated: true)
        }
    }

    @objc func showTimer(_ call: CAPPluginCall) { call.resolve() }
    @objc func hideTimer(_ call: CAPPluginCall) { call.resolve() }

    // MARK: Sign in with Apple

    private var appleSignIn: AppleSignIn?

    @objc func signInWithApple(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty, nonce.count <= 200 else {
            call.reject("Missing nonce")
            return
        }
        DispatchQueue.main.async {
            let request = ASAuthorizationAppleIDProvider().createRequest()
            // No name and no email: we don't want them.
            request.requestedScopes = []
            // Our server's one-time nonce, passed as is; Apple puts it in the ID token.
            request.nonce = nonce
            let flow = AppleSignIn(anchor: self.bridge?.webView?.window) { [weak self] result in
                self?.appleSignIn = nil
                switch result {
                case let .success(credential):
                    guard let tokenData = credential.identityToken, let idToken = String(data: tokenData, encoding: .utf8) else {
                        call.reject("No token")
                        return
                    }
                    var out: [String: Any] = ["idToken": idToken]
                    if let codeData = credential.authorizationCode, let code = String(data: codeData, encoding: .utf8) {
                        out["authorizationCode"] = code
                    }
                    call.resolve(out)
                case let .failure(error):
                    if let e = error as? ASAuthorizationError, e.code == .canceled {
                        call.reject("Sign-in canceled", "canceled")
                    } else {
                        call.reject("Sign-in failed", "failed")
                    }
                }
            }
            self.appleSignIn = flow
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = flow
            controller.presentationContextProvider = flow
            controller.performRequests()
        }
    }

    /// Google sign-in is offered on Android only; iPhone uses Sign in with Apple.
    @objc func signInWithGoogle(_ call: CAPPluginCall) {
        call.unavailable("Sign in with Google is not offered on iPhone.")
    }

    // MARK: Recovery code in iCloud Keychain

    static let keychainService = "app.unstuck.tasks.sync"
    static let keychainAccount = "backup-recovery-code"

    private static func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            // Synced through iCloud Keychain to the person's other Apple devices.
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
        ]
    }

    @objc func getSyncedSecret(_ call: CAPPluginCall) {
        var query = Self.baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            call.resolve(["value": value])
        } else {
            call.resolve(["value": NSNull()])
        }
    }

    @objc func setSyncedSecret(_ call: CAPPluginCall) {
        guard let value = call.getString("value"), !value.isEmpty, value.count <= 200, let data = value.data(using: .utf8) else {
            call.reject("Bad value")
            return
        }
        SecItemDelete(Self.baseQuery() as CFDictionary)
        var add = Self.baseQuery()
        add[kSecValueData as String] = data
        // Synchronizable items can't be "this device only"; available once the phone has been unlocked.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Couldn't save to Keychain (\(status))")
        }
    }

    @objc func removeSyncedSecret(_ call: CAPPluginCall) {
        SecItemDelete(Self.baseQuery() as CFDictionary)
        call.resolve()
    }
}

/// Holds one Sign in with Apple request and reports how it ended.
final class AppleSignIn: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private let anchor: UIWindow?
    private let done: (Result<ASAuthorizationAppleIDCredential, Error>) -> Void

    init(anchor: UIWindow?, done: @escaping (Result<ASAuthorizationAppleIDCredential, Error>) -> Void) {
        self.anchor = anchor
        self.done = done
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        anchor ?? ASPresentationAnchor()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        if let credential = authorization.credential as? ASAuthorizationAppleIDCredential {
            done(.success(credential))
        } else {
            done(.failure(ASAuthorizationError(.unknown)))
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        done(.failure(error))
    }
}
