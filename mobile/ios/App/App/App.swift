import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            // Inside the safe area, because the site doesn't lay itself out around the notch.
            CapacitorView()
                .ignoresSafeArea(.keyboard)
                .background(Color("Background").ignoresSafeArea())
                .onOpenURL { url in
                    StuffViewController.open(url)
                }
        }
    }
}
