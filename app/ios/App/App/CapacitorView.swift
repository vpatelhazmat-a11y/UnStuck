import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        UnstuckBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Registers the app's local plugins, which are not npm packages and so aren't found by `cap sync`.
final class UnstuckBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(UnstuckNativePlugin())
        NotificationActions.shared.wrapCapacitor()
    }
}
