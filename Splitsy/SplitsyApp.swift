import SwiftUI

@main
struct SplitsyApp: App {
    @State private var bill = Bill()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(bill)
        }
    }
}

struct RootView: View {
    @Environment(Bill.self) private var bill

    var body: some View {
        // new id on reset rebuilds the stack, so "Done" lands back on the first screen
        NavigationStack {
            ItemsView()
        }
        .id(bill.sessionID)
    }
}
