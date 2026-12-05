import Foundation
import XCTest
@testable import SplitsyCore

final class BillTests: XCTestCase {
    private func receipt(_ items: [(String, String)], subtotal: String?, tax: String?) -> ParsedReceipt {
        var r = ParsedReceipt()
        r.items = items.map { ParsedReceipt.Item(name: $0.0, price: Decimal(string: $0.1)!) }
        r.subtotal = subtotal.flatMap { Decimal(string: $0) }
        r.tax = tax.flatMap { Decimal(string: $0) }
        return r
    }

    // regression: a receipt with no tax line kept the previous receipt's tax
    func testLoadingANewReceiptDoesNotKeepOldTaxOrTip() {
        let bill = Bill()
        bill.load(receipt([("Burger", "12.00")], subtotal: "12.00", tax: "1.05"))
        bill.usesCustomTip = true
        bill.customTip = 5
        bill.load(receipt([("Latte", "5.25")], subtotal: nil, tax: nil))
        XCTAssertEqual(bill.tax, 0)
        XCTAssertFalse(bill.usesCustomTip)
        XCTAssertEqual(bill.customTip, 0)
        XCTAssertNil(bill.printedSubtotal)
    }

    func testGratuityOnTheReceiptBecomesTheTip() {
        let bill = Bill()
        var withGratuity = receipt([("Burger", "40.00"), ("Pasta", "44.24")], subtotal: "84.24", tax: "6.53")
        withGratuity.gratuity = Decimal(string: "16.85")
        bill.load(withGratuity)
        XCTAssertTrue(bill.usesCustomTip)
        XCTAssertEqual(bill.tip, Decimal(string: "16.85"))
        XCTAssertEqual(bill.receiptGratuity, Decimal(string: "16.85"))

        // the next receipt has none, so it's back to a percent
        bill.load(receipt([("Latte", "5.25")], subtotal: nil, tax: nil))
        XCTAssertFalse(bill.usesCustomTip)
        XCTAssertNil(bill.receiptGratuity)
    }

    func testRemovingSomeoneLeavesTheirItemsUnassigned() {
        let bill = Bill()
        bill.load(receipt([("Burger", "12.00"), ("Fries", "6.00")], subtotal: nil, tax: nil))
        bill.addPerson(named: "Rachel")
        bill.addPerson(named: "Sam")
        bill.toggle(bill.people[1], on: bill.items[0])
        bill.toggleEveryone(on: bill.items[1])
        bill.removePerson(bill.people[1])
        XCTAssertEqual(bill.unassignedItems.map(\.name), ["Burger"])
        XCTAssertEqual(bill.shares().map(\.subtotal), [6])
        XCTAssertEqual(bill.unassignedTotal + bill.shares()[0].total, bill.grandTotal)
    }

    func testResetStartsANewSession() {
        let bill = Bill()
        let before = bill.sessionID
        bill.reset()
        XCTAssertNotEqual(bill.sessionID, before)
    }

    func testFingerprintChangesOnEdits() {
        let bill = Bill()
        bill.load(receipt([("Burger", "12.00")], subtotal: "12.00", tax: nil))
        let start = bill.fingerprint
        XCTAssertEqual(bill.fingerprint, start)
        bill.items[0].price = 13
        XCTAssertNotEqual(bill.fingerprint, start)
    }

    func testConfirmingItemsClearsTheMismatch() {
        let bill = Bill()
        bill.load(receipt([("Burger", "12.00")], subtotal: "14.00", tax: nil))
        XCTAssertEqual(bill.scanMismatch, 2)
        bill.confirmItems()
        XCTAssertNil(bill.scanMismatch)
    }

    // Decimal in, cents through SplitMath, Decimal out: same answer as the fixtures
    func testBrunchSplitThroughTheModel() {
        let bill = Bill()
        bill.load(receipt([("Belini", "9.00"), ("Pancakes", "34.00"), ("Berries", "12.00"), ("Steak", "26.00"), ("Surcharge", "3.24")],
                          subtotal: "84.24", tax: "6.53"))
        ["Rachel", "Sam", "Priya"].forEach { bill.addPerson(named: $0) }
        let (r, s, p) = (bill.people[0], bill.people[1], bill.people[2])
        bill.toggle(r, on: bill.items[0])
        bill.toggleEveryone(on: bill.items[2])
        bill.toggle(r, on: bill.items[3])
        bill.toggleEveryone(on: bill.items[4])
        bill.toggle(s, on: bill.items[1])
        bill.toggle(p, on: bill.items[1])
        bill.tipPercent = 20

        let shares = bill.shares()
        XCTAssertEqual(shares.map(\.total), [Decimal(string: "51.21")!, Decimal(string: "28.21")!, Decimal(string: "28.20")!])
        for share in shares {
            XCTAssertEqual(share.subtotal + share.tax + share.tip, share.total)
        }
    }

    func testNoTipOnAnExcludedDrink() {
        let bill = Bill()
        bill.load(receipt([("Belini", "9.00"), ("Pancakes", "75.24")], subtotal: nil, tax: nil))
        bill.addPerson(named: "Rachel")
        bill.addPerson(named: "Sam")
        bill.toggle(bill.people[0], on: bill.items[0])
        bill.toggle(bill.people[1], on: bill.items[1])
        bill.toggleTip(on: bill.items[0])
        bill.tipPercent = 20
        XCTAssertEqual(bill.shares().map(\.tip), [0, Decimal(string: "15.05")!])
    }
}
