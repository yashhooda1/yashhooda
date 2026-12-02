import Foundation

/// Talks to https://yashhooda.ai/api/watch (api/watch.js in the site repo).
/// The Watch never sees a provider key: it holds one revocable HoodaAgents key (hk_live_…).
struct APIClient {
    static let shared = APIClient()
    var base = URL(string: "https://yashhooda.ai/api/watch")!

    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.waitsForConnectivity = false
        c.httpAdditionalHeaders = ["User-Agent": "HoodaAgents-watchOS/0.1"]
        return URLSession(configuration: c)
    }()

    // MARK: - Models

    struct PairStart: Decodable {
        let userCode: String
        let deviceCode: String
        let expiresIn: Int
        let interval: Int
        let verifyUrl: String
    }

    enum PollResult { case pending, approved(apiKey: String), expired }

    struct HistoryTurn: Codable { let role: String; let content: String }

    struct ChatReply: Decodable {
        struct Usage: Decodable { let plan: String; let remainingToday: Int? }
        let reply: String
        let model: String?
        let usage: Usage?
    }

    struct UsageInfo: Decodable {
        struct Limits: Decodable { let perMinute: Int?; let perDay: Int?; let maxOutputTokens: Int }
        let plan: String
        let keyName: String?
        let usedToday: Int
        let remainingToday: Int?
        let limits: Limits
    }

    struct APIError: LocalizedError {
        let status: Int
        let code: String
        let message: String?
        let retryAfter: Int?
        var isUnauthorized: Bool { status == 401 }
        var errorDescription: String? { message ?? Self.fallback(status: status, code: code) }

        static func fallback(status: Int, code: String) -> String {
            switch status {
            case 401: return "This Watch was signed out. Pair it again."
            case 402: return "Monthly free limit reached. Upgrade at yashhooda.ai."
            case 429: return "Limit reached. Try again later."
            case 503: return "HoodaAgents is paused right now."
            default:  return "Something went wrong (\(code))."
            }
        }
    }

    private struct ErrorBody: Decodable { let error: String?; let message: String?; let retryAfter: Int? }

    // MARK: - Calls

    func pairStart() async throws -> PairStart {
        try await send("pair-start", method: "POST", body: [String: String]())
    }

    func pairPoll(deviceCode: String) async throws -> PollResult {
        struct Out: Decodable { let status: String; let apiKey: String? }
        do {
            let out: Out = try await send("pair-poll", method: "POST", body: ["deviceCode": deviceCode])
            if out.status == "approved", let k = out.apiKey { return .approved(apiKey: k) }
            return .pending
        } catch let e as APIError where e.status == 410 {
            return .expired
        }
    }

    func chat(_ message: String, history: [HistoryTurn], sessionId: String, apiKey: String) async throws -> ChatReply {
        struct Body: Encodable { let message: String; let history: [HistoryTurn]; let sessionId: String }
        return try await send("chat", method: "POST", body: Body(message: message, history: history, sessionId: sessionId), apiKey: apiKey)
    }

    func usage(apiKey: String) async throws -> UsageInfo {
        try await send("usage", method: "GET", body: Optional<String>.none, apiKey: apiKey)
    }

    // MARK: - Transport

    private func send<B: Encodable, T: Decodable>(_ op: String, method: String, body: B?, apiKey: String? = nil) async throws -> T {
        var comps = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        comps.queryItems = [URLQueryItem(name: "op", value: op)]
        var req = URLRequest(url: comps.url!)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let apiKey { req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
        if let body, method != "GET" {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(body)
        }
        let (data, resp) = try await session.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let eb = try? JSONDecoder().decode(ErrorBody.self, from: data)
            let header = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After").flatMap(Int.init)
            throw APIError(status: status, code: eb?.error ?? "http_\(status)", message: eb?.message, retryAfter: eb?.retryAfter ?? header)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
