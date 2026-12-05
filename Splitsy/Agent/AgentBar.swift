import SwiftUI

// chat box on the assign screen
struct AgentBar: View {
    @Environment(Bill.self) private var bill
    @AppStorage("userName") private var userName = ""

    @State private var nameDraft = ""
    @State private var message = ""
    @State private var history: [ChatTurn] = []
    @State private var reply: String?
    @State private var actions: [String] = []
    @State private var billBeforeAgent: WireBill?
    // undo puts the conversation back too, so Claude doesn't see turns that no longer apply
    @State private var historyBeforeAgent: [ChatTurn] = []
    // the bill right after the assistant's change. Undo is only offered while the bill still
    // looks like this, otherwise it would throw away edits made since.
    @State private var fingerprintAfterAgent: [AnyHashable]?
    // AssignView disables the chips while this is true
    @Binding var isWorking: Bool
    @State private var errorText: String?
    @FocusState private var messageFocused: Bool

    private var trimmedMessage: String { message.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let reply {
                replyCard(reply)
            }

            if let errorText {
                Text(errorText)
                    .font(.footnote)
                    .foregroundStyle(.red)
            }

            if userName.isEmpty {
                TextField("Your name, so the assistant knows who \"I\" is", text: $nameDraft)
                    .textFieldStyle(.roundedBorder)
                    .submitLabel(.done)
                    .onSubmit(saveName)
            } else {
                HStack(spacing: 4) {
                    Text("Splitting as \(userName)")
                    Button("Change") {
                        nameDraft = userName
                        userName = ""
                    }
                    .buttonStyle(.borderless)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }

            HStack(alignment: .bottom, spacing: 8) {
                TextField("Who had what? e.g. \"I had the steak, we split the rest\"",
                          text: $message, axis: .vertical)
                    .lineLimit(1...4)
                    .focused($messageFocused)
                    .disabled(isWorking)

                Button {
                    Task { await send() }
                } label: {
                    if isWorking {
                        ProgressView()
                    } else {
                        Image(systemName: "arrow.up.circle.fill").font(.title2)
                    }
                }
                .disabled(trimmedMessage.isEmpty || isWorking)
                .accessibilityLabel("Send")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18))

            if reply == nil {
                Text("Sends the item names, people's names and your message to Claude.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func replyCard(_ reply: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                Label("Assistant", systemImage: "sparkles")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if canUndo {
                    Button("Undo", action: undo).font(.caption.weight(.semibold))
                }
                Button {
                    withAnimation { self.reply = nil }
                } label: {
                    Image(systemName: "xmark").font(.caption)
                }
                .foregroundStyle(.secondary)
                .accessibilityLabel("Dismiss")
            }

            Text(reply).font(.subheadline).lineLimit(6)

            // totals from SplitMath, not the reply text
            let shares = bill.shares()
            if !shares.isEmpty {
                VStack(spacing: 2) {
                    ForEach(shares) { share in
                        HStack {
                            Text(share.person.name)
                            Spacer()
                            Text(share.total, format: .usd).monospacedDigit()
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if !bill.unassignedItems.isEmpty {
                        HStack {
                            Text("Not assigned yet")
                            Spacer()
                            Text(bill.unassignedTotal, format: .usd).monospacedDigit()
                        }
                        .foregroundStyle(.orange)
                        .accessibilityElement(children: .combine)
                    }
                }
                .font(.subheadline)
            }

            if !actions.isEmpty {
                DisclosureGroup("What changed (\(actions.count))") {
                    VStack(alignment: .leading, spacing: 2) {
                        // actions can repeat
                        ForEach(Array(actions.enumerated()), id: \.offset) { _, action in
                            Text("• \(action)")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 14))
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private var canUndo: Bool {
        billBeforeAgent != nil && fingerprintAfterAgent == bill.fingerprint
    }

    private func saveName() {
        // server rejects names over 40 chars
        let name = String(nameDraft.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Bill.maxNameLength))
        if !name.isEmpty { userName = name }
    }

    private func send() async {
        let text = trimmedMessage
        // a quick double tap can start two sends before the button disables
        guard !text.isEmpty, !isWorking else { return }
        if userName.isEmpty { saveName() }

        isWorking = true
        errorText = nil
        defer { isWorking = false }

        let snapshot = bill.wire()
        let session = bill.sessionID
        let fingerprint = bill.fingerprint
        do {
            let response = try await AgentClient.send(AgentRequest(
                bill: snapshot,
                message: text,
                history: history,
                userName: userName.isEmpty ? nil : userName
            ))
            // the bill was cleared or edited while waiting; applying would undo that
            guard bill.sessionID == session else { return }
            guard bill.fingerprint == fingerprint else {
                errorText = "The bill changed while the assistant was working, so its changes weren't applied. Send your message again."
                return
            }
            billBeforeAgent = snapshot
            historyBeforeAgent = history
            withAnimation {
                bill.apply(response.bill)
                reply = response.reply
                actions = response.actions
            }
            fingerprintAfterAgent = bill.fingerprint
            history.append(ChatTurn(role: "user", text: text))
            history.append(ChatTurn(role: "assistant", text: response.reply))
            history = Array(history.suffix(10))
            message = ""
            messageFocused = false
        } catch {
            errorText = error.localizedDescription
        }
    }

    private func undo() {
        guard let previous = billBeforeAgent, canUndo else { return }
        withAnimation {
            bill.apply(previous)
            history = historyBeforeAgent
            billBeforeAgent = nil
            fingerprintAfterAgent = nil
            reply = nil
            actions = []
        }
    }
}
