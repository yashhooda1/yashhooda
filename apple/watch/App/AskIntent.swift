import AppIntents

/// "Ask HoodaAgents" — runs from Siri, the Shortcuts app, or the Ultra's Action Button
/// (Settings > Action Button > Shortcut > Ask HoodaAgents). Answers are spoken/shown by the system.
struct AskHoodaAgentsIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask HoodaAgents"
    static var description = IntentDescription("Ask HoodaAgents a question and get a short answer.")
    static var openAppWhenRun = false

    @Parameter(title: "Question", requestValueDialog: "What do you want to ask?")
    var question: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let key = KeychainStore.loadKey() else {
            return .result(dialog: "Open HoodaAgents on your Watch and pair it first.")
        }
        var sessionId = UserDefaults.standard.string(forKey: "sessionId") ?? ""
        if sessionId.isEmpty {
            sessionId = UUID().uuidString
            UserDefaults.standard.set(sessionId, forKey: "sessionId")
        }
        do {
            let r = try await APIClient.shared.chat(String(question.prefix(1000)), history: [], sessionId: sessionId, apiKey: key)
            return .result(dialog: IntentDialog(stringLiteral: r.reply))
        } catch {
            return .result(dialog: IntentDialog(stringLiteral: error.localizedDescription))
        }
    }
}

struct HoodaAgentsShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskHoodaAgentsIntent(),
            phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) a question"],
            shortTitle: "Ask",
            systemImageName: "sparkles"
        )
    }
}
