import Foundation

enum AgentError: LocalizedError {
    case server(String)

    var errorDescription: String? {
        switch self {
        case .server(let message): message
        }
    }
}

/// Sends the bill and the user's message to the Splitsy server, which runs the Claude agent.
enum AgentClient {
    static func send(_ body: AgentRequest) async throws -> AgentResponse {
        var request = URLRequest(url: AgentConfig.endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 60
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(AgentConfig.appSecret, forHTTPHeaderField: "x-splitsy-secret")
        request.httpBody = try JSONEncoder().encode(body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw AgentError.server("No response from the server.")
        }
        guard http.statusCode == 200 else {
            let message = (try? JSONDecoder().decode(AgentErrorBody.self, from: data))?.error
            throw AgentError.server(message ?? "Server error (\(http.statusCode)).")
        }
        return try JSONDecoder().decode(AgentResponse.self, from: data)
    }
}
