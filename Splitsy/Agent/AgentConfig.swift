import Foundation

// Fill these in after deploying the server to Vercel.
// This file is in .gitignore so your secret never ends up on GitHub.
enum AgentConfig {
    /// Your Vercel URL + /api/agent
    static let endpoint = URL(string: "https://YOUR-PROJECT.vercel.app/api/agent")!

    /// Must match SPLITSY_APP_SECRET in Vercel's environment variables.
    static let appSecret = "PASTE-THE-SAME-SECRET-HERE"
}
