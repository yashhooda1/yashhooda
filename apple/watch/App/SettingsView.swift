import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var confirmSignOut = false

    var body: some View {
        List {
            Section("Account") {
                LabeledContent("Plan", value: (model.plan ?? "—").capitalized)
                LabeledContent("Left today", value: model.remainingToday.map(String.init) ?? "Unlimited")
            }
            Section {
                Toggle("Read answers aloud", isOn: $model.readAloud)
                Button("Clear conversation") { model.clearChat() }
            }
            Section {
                Button("Sign out", role: .destructive) { confirmSignOut = true }
            } footer: {
                Text("Signing out deletes this Watch's key. Revoke it at yashhooda.ai/#watch too.")
            }
        }
        .navigationTitle("Settings")
        .confirmationDialog("Sign out of HoodaAgents?", isPresented: $confirmSignOut) {
            Button("Sign out", role: .destructive) { model.signOut() }
        }
        .task { await model.refreshUsage() }
    }
}
