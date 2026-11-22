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
        // endpoint is .../api/agent, swap the last path component
        let url = AgentConfig.endpoint.deletingLastPathComponent().appendingPathComponent(path)
        var request = URLRequest(url: url)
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
        return try JSONDecoder().decode(Response.self, from: data)
    }
}
