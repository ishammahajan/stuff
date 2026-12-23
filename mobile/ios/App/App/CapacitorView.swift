import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        StuffViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Shows the Stuff site, and opens its Pi screen for `stuff://pi` links.
final class StuffViewController: CAPBridgeViewController {
    private static weak var current: StuffViewController?
    /// A link that waits for the web view. A launch from a link delivers it before the site has loaded.
    private static var pending: URL?
    private var loading: NSKeyValueObservation?

    /// Handles `stuff://pi`, with the pairing secret after `#` when it comes from a pairing code.
    /// Any other link only brings the app to the front.
    static func open(_ link: URL) {
        guard link.scheme == "stuff", link.host == "pi" else { return }
        pending = link
        current?.openPending()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        Self.current = self
        loading = webView?.observe(\.isLoading) { [weak self] _, _ in
            DispatchQueue.main.async { self?.openPending() }
        }
    }

    private func openPending() {
        // Interrupting a load counts as a failure, and Capacitor would show the offline page.
        guard let link = Self.pending, let webView, !webView.isLoading, let server = bridge?.config.serverURL,
              var target = URLComponents(url: server, resolvingAgainstBaseURL: false) else { return }
        Self.pending = nil
        target.path = "/pi"
        target.fragment = link.fragment
        // Loading the open screen again would lose unsent replies.
        if link.fragment == nil, webView.url?.host == server.host, webView.url?.path == "/pi" { return }
        if let url = target.url { webView.load(URLRequest(url: url)) }
    }
}
