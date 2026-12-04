import Foundation

enum AgentError: LocalizedError {
    case server(String)

    var errorDescription: String? {
        switch self {
        case .server(let message): message
        }
    }
}

enum AgentClient {
    // POST /api/agent
    static func send(_ body: AgentRequest) async throws -> AgentResponse {
        try await post("agent", body)
    }

    // POST /api/rescan
    static func rescan(_ body: RescanRequest) async throws -> RescanResponse {
        try await post("rescan", body)
    }

    private static func post<Body: Encodable, Response: Decodable>(_ path: String, _ body: Body) async throws -> Response {
        guard !AgentConfig.endpoint.absoluteString.contains("YOUR-PROJECT") else {
            throw AgentError.server("The assistant isn't set up. Add your server URL in AgentConfig.swift.")
        }
        // endpoint is .../api/agent, swap the last path component
        let url = AgentConfig.endpoint.deletingLastPathComponent().appendingPathComponent(path)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        // longer than the server's timeout so we get its error instead
        request.timeoutInterval = 65
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(AgentConfig.appSecret, forHTTPHeaderField: "x-splitsy-secret")
        request.httpBody = try JSONEncoder().encode(body)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch let error as URLError {
            throw AgentError.server(message(for: error))
        }

        guard let http = response as? HTTPURLResponse else {
            throw AgentError.server("No response from the server.")
        }
        guard http.statusCode == 200 else {
            let serverMessage = (try? JSONDecoder().decode(AgentErrorBody.self, from: data))?.error
            switch http.statusCode {
            case 401, 503 where serverMessage == "The server isn't configured yet.":
                throw AgentError.server("Splitsy's server isn't set up correctly. Check the secret in AgentConfig.swift and on Vercel.")
            default:
                throw AgentError.server(serverMessage ?? "Server error (\(http.statusCode)). Please try again.")
            }
        }
        do {
            return try JSONDecoder().decode(Response.self, from: data)
        } catch {
            throw AgentError.server("The server sent back something unexpected. Please try again.")
        }
    }

    private static func message(for error: URLError) -> String {
        switch error.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff:
            return "You're offline. You can still split the bill by tapping names."
        case .timedOut:
            return "The assistant took too long. Please try again."
        case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed:
            return "Couldn't reach Splitsy's server. Check the URL in AgentConfig.swift."
        default:
            return "Network error: \(error.localizedDescription)"
        }
    }
}
