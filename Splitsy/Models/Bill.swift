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

    init(id: UUID = UUID(), name: String, price: Decimal, assignees: Set<UUID> = []) {
        self.id = id
        self.name = name
        self.price = price
        self.assignees = assignees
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

    // keeps colors unique after someone's removed
    var nextColorIndex = 0

    // MARK: Totals

    var subtotal: Decimal { items.reduce(0) { $0 + $1.price } }

    // tip is on the pre-tax subtotal
    var tip: Decimal {
        usesCustomTip ? customTip : (subtotal * tipPercent / 100).roundedToCents()
    }

    var grandTotal: Decimal { subtotal + tax + tip }

    var unassignedItems: [LineItem] { items.filter { $0.assignees.isEmpty } }

    // nil if it matches or there's no printed subtotal
    var scanMismatch: Decimal? {
        guard let printed = printedSubtotal else { return nil }
        let diff = printed - subtotal
        return diff == 0 ? nil : diff
    }

    // MARK: Editing

    func load(_ receipt: ParsedReceipt) {
        items = receipt.items.map { LineItem(name: $0.name, price: $0.price) }
        printedSubtotal = receipt.subtotal
        printedTotal = receipt.total
        if let scannedTax = receipt.tax { tax = scannedTax }
    }

    func addPerson(named name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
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
        nextColorIndex = 0
    }

    // MARK: Splitting

    // shared items split evenly, tax + tip proportional to each person's subtotal
    func shares() -> [PersonShare] {
        var subtotals: [UUID: Decimal] = [:]
        var lines: [UUID: [PersonShare.Line]] = [:]

        for item in items where !item.assignees.isEmpty {
            let count = item.assignees.count
            let part = item.price / Decimal(count)
            let label = count > 1 ? "\(item.name) (1/\(count))" : item.name
            for personID in item.assignees {
                subtotals[personID, default: 0] += part
                lines[personID, default: []].append(.init(name: label, amount: part.roundedToCents()))
            }
        }

        let billSubtotal = subtotal
        let tipAmount = tip
        let exact: [(sub: Decimal, tax: Decimal, tip: Decimal)] = people.map { person in
            let sub = subtotals[person.id] ?? 0
            guard billSubtotal != 0 else { return (sub, 0, 0) }
            let ratio = sub / billSubtotal
            return (sub, tax * ratio, tipAmount * ratio)
        }
        let totals = Decimal.allocateCents(exact.map { $0.sub + $0.tax + $0.tip })

        return people.indices.map { i in
            PersonShare(
                person: people[i],
                lines: lines[people[i].id] ?? [],
                subtotal: exact[i].sub.roundedToCents(),
                tax: exact[i].tax.roundedToCents(),
                tip: exact[i].tip.roundedToCents(),
                total: totals[i]
            )
        }
    }
}

// MARK: - Money helpers

extension Decimal {
    // a 0.01 literal goes through Double and isn't exact
    static let cent = Decimal(sign: .plus, exponent: -2, significand: 1)

    func roundedToCents(_ mode: NSDecimalNumber.RoundingMode = .plain) -> Decimal {
        var value = self
        var result = Decimal()
        NSDecimalRound(&result, &value, 2, mode)
        return result
    }

    // largest remainder rounding, so everyone's totals add up to the bill exactly
    static func allocateCents(_ amounts: [Decimal]) -> [Decimal] {
        guard !amounts.isEmpty else { return [] }
        let target = amounts.reduce(0, +).roundedToCents()
        var result = amounts.map { $0.roundedToCents(.down) }
        var leftover = target - result.reduce(0, +)
        let order = amounts.indices.sorted {
            (amounts[$0] - result[$0]) > (amounts[$1] - result[$1])
        }
        var k = 0
        while leftover >= cent {
            result[order[k % order.count]] += cent
            leftover -= cent
            k += 1
        }
        return result
    }
}
