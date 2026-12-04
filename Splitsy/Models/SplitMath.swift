import Foundation

// Same algorithm as server/lib/split.ts (comments there). Both are tested against
// fixtures/split-cases.json, so keep them in sync.

struct SplitItem: Codable, Equatable {
    var cents: Int
    // person indexes, any order
    var people: [Int]
    var excludedFromTip: Bool
}

struct SplitInput: Codable, Equatable {
    var items: [SplitItem]
    var peopleCount: Int
    var taxCents: Int
    // 18% = 1800, 17.5% = 1750
    var tipBasisPoints: Int
    // nil = use tipBasisPoints
    var customTipCents: Int?
}

struct SplitPerson: Codable, Equatable {
    // [itemIndex, cents]
    var items: [[Int]]
    var subtotal: Int
    var tax: Int
    var tip: Int
    var total: Int
}

struct SplitTotals: Codable, Equatable {
    var subtotal: Int
    var tax: Int
    var tip: Int
    var total: Int
}

struct SplitResult: Codable, Equatable {
    var people: [SplitPerson]
    var subtotal: Int
    var tippableSubtotal: Int
    var tip: Int
    var total: Int
    // what nobody has been assigned yet
    var unassigned: SplitTotals
}

enum SplitMath {
    // floor division. Swift's / rounds toward zero, which is wrong for negative discounts
    static func floorDiv(_ n: Int, _ d: Int) -> (quotient: Int, remainder: Int) {
        var q = n / d
        var r = n % d
        if r != 0 && ((r < 0) != (d < 0)) {
            q -= 1
            r += d
        }
        return (q, r)
    }

    // round half away from zero
    static func roundDiv(_ n: Int, _ d: Int) -> Int {
        let sign = n.signum() * d.signum()
        let (q, r) = floorDiv(abs(n), abs(d))
        return sign * (2 * r >= abs(d) ? q + 1 : q)
    }

    static func tipCents(_ input: SplitInput) -> Int {
        if let custom = input.customTipCents { return custom }
        let tippable = input.items.reduce(0) { $0 + ($1.excludedFromTip ? 0 : $1.cents) }
        return max(0, roundDiv(tippable * input.tipBasisPoints, 10_000))
    }

    // largest remainder method, ties go to the lower index.
    // if total is 0 everything goes to the last bucket (unassigned)
    static func allocate(_ amount: Int, weights: [Int], total: Int) -> [Int] {
        guard total > 0 else {
            return weights.indices.map { $0 == weights.count - 1 ? amount : 0 }
        }
        let parts = weights.map { floorDiv(amount * $0, total) }
        var result = parts.map(\.quotient)
        var leftover = amount - result.reduce(0, +)
        let order = parts.indices.sorted { a, b in
            parts[a].remainder != parts[b].remainder ? parts[a].remainder > parts[b].remainder : a < b
        }
        var k = 0
        while leftover > 0 {
            result[order[k % order.count]] += 1
            leftover -= 1
            k += 1
        }
        return result
    }

    static func compute(_ input: SplitInput) -> SplitResult {
        let n = max(0, input.peopleCount)
        var people = Array(repeating: SplitPerson(items: [], subtotal: 0, tax: 0, tip: 0, total: 0), count: n)
        var tippableByPerson = Array(repeating: 0, count: n)
        var unassignedSubtotal = 0
        var unassignedTippable = 0

        for (itemIndex, item) in input.items.enumerated() {
            let who = Array(Set(item.people.filter { $0 >= 0 && $0 < n })).sorted()
            if who.isEmpty {
                unassignedSubtotal += item.cents
                if !item.excludedFromTip { unassignedTippable += item.cents }
                continue
            }
            let (base, extra) = floorDiv(item.cents, who.count)
            for (k, p) in who.enumerated() {
                // rotate the extra cents between people
                let position = (k - (itemIndex % who.count) + who.count) % who.count
                let cents = base + (position < extra ? 1 : 0)
                people[p].items.append([itemIndex, cents])
                people[p].subtotal += cents
                if !item.excludedFromTip { tippableByPerson[p] += cents }
            }
        }

        let subtotal = input.items.reduce(0) { $0 + $1.cents }
        let tippableSubtotal = input.items.reduce(0) { $0 + ($1.excludedFromTip ? 0 : $1.cents) }
        let tip = tipCents(input)

        let byItems = people.map(\.subtotal) + [unassignedSubtotal]
        let tax = allocate(input.taxCents, weights: byItems, total: subtotal)
        // fixed tip but nothing tippable: fall back to subtotal
        let tips = tippableSubtotal > 0
            ? allocate(tip, weights: tippableByPerson + [unassignedTippable], total: tippableSubtotal)
            : allocate(tip, weights: byItems, total: subtotal)

        for i in people.indices {
            people[i].tax = tax[i]
            people[i].tip = tips[i]
            people[i].total = people[i].subtotal + people[i].tax + people[i].tip
        }
        let unassigned = SplitTotals(
            subtotal: unassignedSubtotal,
            tax: tax[n],
            tip: tips[n],
            total: unassignedSubtotal + tax[n] + tips[n]
        )
        return SplitResult(
            people: people,
            subtotal: subtotal,
            tippableSubtotal: tippableSubtotal,
            tip: tip,
            total: subtotal + input.taxCents + tip,
            unassigned: unassigned
        )
    }
}
