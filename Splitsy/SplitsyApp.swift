import SwiftUI

@main
struct SplitsyApp: App {
    @State private var bill = Bill()

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                ItemsView()
            }
            .environment(bill)
        }
    }
}
