import Foundation

// keep in sync with server/lib/bill.ts and server/lib/agent.ts
// money goes over as strings to avoid Decimal -> Double rounding

struct WireItem: Codable {
    var id: String
    var name: String
    var price: String
    var assignees: [String]
    // optional for older servers
    var excludedFromTip: Bool?
}

struct WirePerson: Codable {
    var id: String
    var name: String
}

struct WireBill: Codable {
    var items: [WireItem]
    var people: [WirePerson]
    var tax: String
    var tipPercent: String
    var usesCustomTip: Bool
    var customTip: String
}

struct ChatTurn: Codable, Identifiable {
    var id = UUID()
    var role: String  // "user" | "assistant"
    var text: String

    enum CodingKeys: String, CodingKey { case role, text }
}

struct AgentRequest: Codable {
    var bill: WireBill
    var message: String
    var history: [ChatTurn]
    var userName: String?
}

struct AgentResponse: Codable {
    var bill: WireBill
    var reply: String
    var actions: [String]
}

struct AgentErrorBody: Codable {
    var error: String
}

extension Bill {
    func wire() -> WireBill {
        WireBill(
            items: items.map {
                // server's length limits
                WireItem(id: $0.id.uuidString, name: String($0.name.prefix(100)), price: $0.price.moneyString,
                         assignees: $0.assignees.map(\.uuidString), excludedFromTip: $0.excludedFromTip)
            },
            people: people.map { WirePerson(id: $0.id.uuidString, name: String($0.name.prefix(Bill.maxNameLength))) },
            tax: tax.moneyString,
            tipPercent: "\(tipPercent.roundedToCents())",
            usesCustomTip: usesCustomTip,
            customTip: customTip.moneyString
        )
    }

    // existing people keep their colors
    func apply(_ wire: WireBill) {
        var updatedPeople: [Person] = []
        for incoming in wire.people {
            guard let id = UUID(uuidString: incoming.id) else { continue }
            if var existing = people.first(where: { $0.id == id }) {
                existing.name = incoming.name
                updatedPeople.append(existing)
            } else {
                updatedPeople.append(Person(id: id, name: incoming.name, colorIndex: nextColorIndex))
                nextColorIndex += 1
            }
        }
        people = updatedPeople

        items = wire.items.compactMap { incoming in
            guard let id = UUID(uuidString: incoming.id),
                  let price = Decimal(string: incoming.price) else { return nil }
            return LineItem(id: id, name: incoming.name, price: price,
                            assignees: Set(incoming.assignees.compactMap { UUID(uuidString: $0) }),
                            excludedFromTip: incoming.excludedFromTip ?? false)
        }

        tax = Decimal(string: wire.tax) ?? tax
        tipPercent = Decimal(string: wire.tipPercent) ?? tipPercent
        usesCustomTip = wire.usesCustomTip
        customTip = Decimal(string: wire.customTip) ?? 0
    }
}

extension Decimal {
    var moneyString: String { "\(roundedToCents())" }
}
