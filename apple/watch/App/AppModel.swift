import Foundation
import SwiftUI
import AVFoundation

struct ChatMessage: Identifiable, Equatable {
    enum Role: String { case user, assistant }
    let id = UUID()
    let role: Role
    let text: String
    var isError = false
}

@MainActor
final class AppModel: ObservableObject {
    enum Phase: Equatable {
        case unpaired
        case pairing(code: String, verifyUrl: String)
        case paired
    }

    @Published var phase: Phase = KeychainStore.loadKey() == nil ? .unpaired : .paired
    @Published var messages: [ChatMessage] = []
    @Published var isSending = false
    @Published var remainingToday: Int?
    @Published var plan: String?
    @Published var pairingError: String?
    @Published var readAloud = UserDefaults.standard.bool(forKey: "readAloud") {
        didSet { UserDefaults.standard.set(readAloud, forKey: "readAloud") }
    }

    private let api = APIClient.shared
    private var pairingTask: Task<Void, Never>?
    private let speech = AVSpeechSynthesizer()

    /// One id per install so the server can keep a short memory of this Watch's conversation.
    private var sessionId: String {
        if let s = UserDefaults.standard.string(forKey: "sessionId") { return s }
        let s = UUID().uuidString
        UserDefaults.standard.set(s, forKey: "sessionId")
        return s
    }

    // MARK: - Pairing (device-code flow)

    func startPairing() {
        pairingTask?.cancel()
        pairingError = nil
        pairingTask = Task {
            do {
                let start = try await api.pairStart()
                phase = .pairing(code: start.userCode, verifyUrl: start.verifyUrl)
                let deadline = Date().addingTimeInterval(TimeInterval(start.expiresIn))
                while !Task.isCancelled && Date() < deadline {
                    try await Task.sleep(nanoseconds: UInt64(max(start.interval, 3)) * 1_000_000_000)
                    switch try await api.pairPoll(deviceCode: start.deviceCode) {
                    case .pending: continue
                    case .approved(let key):
                        KeychainStore.saveKey(key)
                        phase = .paired
                        await refreshUsage()
                        return
                    case .expired:
                        break
                    }
                    break
                }
                if !Task.isCancelled {
                    phase = .unpaired
                    pairingError = "Code expired. Try again."
                }
            } catch is CancellationError {
            } catch {
                phase = .unpaired
                pairingError = error.localizedDescription
            }
        }
    }

    func cancelPairing() {
        pairingTask?.cancel()
        phase = .unpaired
    }

    func signOut() {
        KeychainStore.deleteKey()
        messages.removeAll()
        remainingToday = nil
        plan = nil
        phase = .unpaired
    }

    // MARK: - Chat

    func send(_ raw: String) async {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isSending, let key = KeychainStore.loadKey() else { return }
        let history = messages.filter { !$0.isError }.suffix(6).map { APIClient.HistoryTurn(role: $0.role.rawValue, content: $0.text) }
        messages.append(ChatMessage(role: .user, text: String(text.prefix(1000))))
        isSending = true
        defer { isSending = false }
        do {
            let r = try await api.chat(String(text.prefix(1000)), history: Array(history), sessionId: sessionId, apiKey: key)
            messages.append(ChatMessage(role: .assistant, text: r.reply))
            remainingToday = r.usage?.remainingToday
            plan = r.usage?.plan ?? plan
            if readAloud { speak(r.reply) }
        } catch let e as APIClient.APIError where e.isUnauthorized {
            signOut()
        } catch {
            messages.append(ChatMessage(role: .assistant, text: error.localizedDescription, isError: true))
        }
    }

    func refreshUsage() async {
        guard let key = KeychainStore.loadKey() else { return }
        do {
            let u = try await api.usage(apiKey: key)
            remainingToday = u.remainingToday
            plan = u.plan
        } catch let e as APIClient.APIError where e.isUnauthorized {
            signOut()
        } catch { /* keep last known */ }
    }

    func clearChat() {
        messages.removeAll()
        UserDefaults.standard.removeObject(forKey: "sessionId")   // fresh server-side memory too
    }

    private func speak(_ text: String) {
        speech.stopSpeaking(at: .immediate)
        speech.speak(AVSpeechUtterance(string: text))
    }
}
