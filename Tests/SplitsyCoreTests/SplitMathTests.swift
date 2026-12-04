import Foundation
import XCTest
@testable import SplitsyCore

final class SplitMathTests: XCTestCase {
    struct Fixture: Decodable {
        var name: String
        var input: SplitInput
        var expected: SplitResult
    }

    // same fixtures as the TS tests
    func testMatchesSharedFixtures() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("fixtures/split-cases.json")
        let fixtures = try JSONDecoder().decode([Fixture].self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(fixtures.count, 10)
        for fixture in fixtures {
            XCTAssertEqual(SplitMath.compute(fixture.input), fixture.expected, fixture.name)
        }
    }

    func testBrunchReceiptByHand() {
        let input = SplitInput(
            items: [
                .init(cents: 900, people: [0], excludedFromTip: false),
                .init(cents: 3400, people: [1, 2], excludedFromTip: false),
                .init(cents: 1200, people: [0, 1, 2], excludedFromTip: false),
                .init(cents: 2600, people: [0], excludedFromTip: false),
                .init(cents: 324, people: [0, 1, 2], excludedFromTip: false),
            ],
            peopleCount: 3, taxCents: 653, tipBasisPoints: 2000, customTipCents: nil
        )
        let result = SplitMath.compute(input)
        XCTAssertEqual(result.people.map(\.total), [5121, 2821, 2820])
        XCTAssertEqual(result.total, 10762)
    }

    // regression
    func testExcludedDrinkOnlyPersonPaysNoTip() {
        let input = SplitInput(
            items: [
                .init(cents: 900, people: [0], excludedFromTip: true),
                .init(cents: 7524, people: [1], excludedFromTip: false),
            ],
            peopleCount: 2, taxCents: 0, tipBasisPoints: 2000, customTipCents: nil
        )
        let result = SplitMath.compute(input)
        XCTAssertEqual(result.people[0].tip, 0)
        XCTAssertEqual(result.people[1].tip, 1505)
    }

    func testIntegerHelpersRoundLikeTheServer() {
        XCTAssertEqual(SplitMath.floorDiv(-7, 3).quotient, -3)
        XCTAssertEqual(SplitMath.floorDiv(-7, 3).remainder, 2)
        XCTAssertEqual(SplitMath.roundDiv(5, 2), 3)
        XCTAssertEqual(SplitMath.roundDiv(-5, 2), -3)
        XCTAssertEqual(SplitMath.allocate(10, weights: [1, 1, 1], total: 3), [4, 3, 3])
        XCTAssertEqual(SplitMath.allocate(5, weights: [0, 0], total: 0), [0, 5])
    }

    func testEveryColumnAddsUpOnRandomBills() {
        var generator = SeededGenerator(seed: 7)
        for _ in 0..<2000 {
            let peopleCount = Int.random(in: 0...6, using: &generator)
            let items = (0..<Int.random(in: 0...12, using: &generator)).map { _ in
                SplitItem(
                    cents: Bool.random(using: &generator) && Int.random(in: 0...9, using: &generator) == 0
                        ? -Int.random(in: 1...1500, using: &generator)
                        : Int.random(in: 0...10_000, using: &generator),
                    people: peopleCount == 0 ? [] : (0..<Int.random(in: 0...peopleCount, using: &generator)).map { _ in
                        Int.random(in: 0..<peopleCount, using: &generator)
                    },
                    excludedFromTip: Int.random(in: 0...4, using: &generator) == 0
                )
            }
            let input = SplitInput(
                items: items, peopleCount: peopleCount,
                taxCents: Int.random(in: 0...5000, using: &generator),
                tipBasisPoints: Int.random(in: 0...3000, using: &generator),
                customTipCents: Int.random(in: 0...4, using: &generator) == 0 ? Int.random(in: 0...5000, using: &generator) : nil
            )
            let result = SplitMath.compute(input)
            for person in result.people {
                XCTAssertEqual(person.subtotal + person.tax + person.tip, person.total)
                XCTAssertEqual(person.items.reduce(0) { $0 + $1[1] }, person.subtotal)
            }
            XCTAssertEqual(result.people.reduce(0) { $0 + $1.total } + result.unassigned.total, result.total)
            XCTAssertEqual(result.people.reduce(0) { $0 + $1.tax } + result.unassigned.tax, input.taxCents)
        }
    }
}

// SplitMix64
struct SeededGenerator: RandomNumberGenerator {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
}
