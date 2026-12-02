import SwiftUI

@main
struct HoodaAgentsApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                switch model.phase {
                case .paired:            ChatView()
                case .unpaired, .pairing: PairingView()
                }
            }
            .environmentObject(model)
        }
    }
}
