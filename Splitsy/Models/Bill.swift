import Foundation
import Observation

struct Person: Identifiable, Hashable {
    let id: UUID
    var name: String
    var colorIndex: Int

    init(id: UUID = UUID(), name: String, colorIndex: Int) {
        self.id = id
        self.name = name
        self.colorIndex = colorIndex
    }
}

struct LineItem: Identifiable, Hashable {
    let id: UUID
    var name: String
    var price: Decimal
    var assignees: Set<UUID>
    // e.g. no tip on drinks
    var excludedFromTip: Bool

    init(id: UUID = UUID(), name: String, price: Decimal, assignees: Set<UUID> = [], excludedFromTip: Bool = false) {
        self.id = id
        self.name = name
        self.price = price
        self.assignees = assignees
        self.excludedFromTip = excludedFromTip
    }
}

struct PersonShare: Identifiable {
    struct Line: Identifiable {
        let id = UUID()
        let name: String
        let amount: Decimal
    }

    let person: Person
    let lines: [Line]
    let subtotal: Decimal
    let tax: Decimal
    let tip: Decimal
    let total: Decimal
    var id: UUID { person.id }
}

@Observable
final class Bill {
    var items: [LineItem] = []
    var people: [Person] = []

    var tax: Decimal = 0
    var tipPercent: Decimal = 18
    var usesCustomTip = false
    var customTip: Decimal = 0

    // printed on the receipt (if OCR found them), used to check the scan
    var printedSubtotal: Decimal?
    var printedTotal: Decimal?
    // gratuity or service charge printed on the receipt, used as the tip
    var receiptGratuity: Decimal?

    // keeps colors unique after someone's removed
    var nextColorIndex = 0

    // matches the server's limit
    static let maxNameLength = 40

    // changes on reset (RootView uses it to go back to the first screen)
    private(set) var sessionID = UUID()

    // MARK: Totals

    var subtotal: Decimal { items.reduce(0) { $0 + $1.price } }

    // pre-tax, minus anything left out of the tip
    var tippableSubtotal: Decimal {
        items.reduce(0) { $0 + ($1.excludedFromTip ? 0 : $1.price) }
    }

    var tip: Decimal { .fromCents(SplitMath.tipCents(splitInput())) }

    var grandTotal: Decimal { subtotal + tax + tip }

    var unassignedItems: [LineItem] { items.filter { $0.assignees.isEmpty } }

    var itemsLeftOutOfTip: [LineItem] { items.filter(\.excludedFromTip) }

    // nil if it matches or there's no printed subtotal
    var scanMismatch: Decimal? {
        guard let printed = printedSubtotal else { return nil }
        let diff = printed - subtotal
        return diff == 0 ? nil : diff
    }

    // MARK: Editing

    // replaces everything that came from the last receipt, so nothing carries over
    // (a receipt with no tax line used to keep the previous receipt's tax)
    func load(_ receipt: ParsedReceipt) {
        items = receipt.items.map { LineItem(name: $0.name, price: $0.price) }
        printedSubtotal = receipt.subtotal
        printedTotal = receipt.total
        tax = receipt.tax ?? 0
        // the restaurant already added a tip; adding the default percent too would double it
        receiptGratuity = receipt.gratuity
        if let gratuity = receipt.gratuity, gratuity > 0 {
            usesCustomTip = true
            customTip = gratuity
        } else {
            usesCustomTip = false
            customTip = 0
        }
    }

    // changes whenever anything the split depends on changes; used to spot edits
    // made while a request was out
    var fingerprint: [AnyHashable] { [items, people, tax, tipPercent, usesCustomTip, customTip] }

    // the user checked the receipt and says the items are right, so stop warning
    func confirmItems() {
        printedSubtotal = subtotal
    }

    func addPerson(named name: String) {
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxNameLength))
        guard !trimmed.isEmpty else { return }
        people.append(Person(name: trimmed, colorIndex: nextColorIndex))
        nextColorIndex += 1
    }

    func removePerson(_ person: Person) {
        people.removeAll { $0.id == person.id }
        for i in items.indices {
            items[i].assignees.remove(person.id)
        }
    }

    func toggle(_ person: Person, on item: LineItem) {
        guard let i = items.firstIndex(where: { $0.id == item.id }) else { return }
        if items[i].assignees.contains(person.id) {
            items[i].assignees.remove(person.id)
        } else {
            items[i].assignees.insert(person.id)
        }
    }

    func toggleTip(on item: LineItem) {
        guard let i = items.firstIndex(where: { $0.id == item.id }) else { return }
        items[i].excludedFromTip.toggle()
    }

    func toggleEveryone(on item: LineItem) {
        guard let i = items.firstIndex(where: { $0.id == item.id }) else { return }
        let everyone = Set(people.map(\.id))
        items[i].assignees = items[i].assignees == everyone ? [] : everyone
    }

    func reset() {
        items = []
        people = []
        tax = 0
        tipPercent = 18
        usesCustomTip = false
        customTip = 0
        printedSubtotal = nil
        printedTotal = nil
        receiptGratuity = nil
        nextColorIndex = 0
        sessionID = UUID()
    }

    // MARK: Splitting

    // math is in SplitMath, this just converts to/from cents
    func splitInput() -> SplitInput {
        let index = Dictionary(uniqueKeysWithValues: people.enumerated().map { ($1.id, $0) })
        return SplitInput(
            items: items.map { item in
                SplitItem(
                    cents: item.price.cents,
                    people: item.assignees.compactMap { index[$0] },
                    excludedFromTip: item.excludedFromTip
                )
            },
            peopleCount: people.count,
            taxCents: tax.cents,
            // basis points = percent * 100
            tipBasisPoints: tipPercent.cents,
            customTipCents: usesCustomTip ? customTip.cents : nil
        )
    }

    func split() -> SplitResult { SplitMath.compute(splitInput()) }

    // unassigned items plus their tax and tip
    var unassignedTotal: Decimal { .fromCents(split().unassigned.total) }

    func shares() -> [PersonShare] {
        let result = split()
        return people.indices.map { i in
            let r = result.people[i]
            let lines = r.items.map { pair -> PersonShare.Line in
                let item = items[pair[0]]
                let count = item.assignees.count
                let label = count > 1 ? "\(item.name) (1/\(count))" : item.name
                return .init(name: label, amount: .fromCents(pair[1]))
            }
            return PersonShare(
                person: people[i],
                lines: lines,
                subtotal: .fromCents(r.subtotal),
                tax: .fromCents(r.tax),
                tip: .fromCents(r.tip),
                total: .fromCents(r.total)
            )
        }
    }
}

// MARK: - Money helpers

extension Decimal {
    func roundedToCents(_ mode: NSDecimalNumber.RoundingMode = .plain) -> Decimal {
        var value = self
        var result = Decimal()
        NSDecimalRound(&result, &value, 2, mode)
        return result
    }

    // half away from zero, same as the server
    var cents: Int {
        var value = self * 100
        var result = Decimal()
        NSDecimalRound(&result, &value, 0, .plain)
        return NSDecimalNumber(decimal: result).intValue
    }

    static func fromCents(_ cents: Int) -> Decimal {
        Decimal(cents) / 100
    }
}
