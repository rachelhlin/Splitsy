import Foundation

// Copy to Splitsy/Agent/AgentConfig.swift (gitignored) and fill in:
//   cp config/AgentConfig.example.swift Splitsy/Agent/AgentConfig.swift
// The app works without a server; only the chat box and AI re-reads need it.
enum AgentConfig {
    // your Vercel deployment + /api/agent
    static let endpoint = URL(string: "https://YOUR-PROJECT.vercel.app/api/agent")!

    // same value as SPLITSY_APP_SECRET on the server
    static let appSecret = "PASTE-THE-SAME-SECRET-HERE"
}
