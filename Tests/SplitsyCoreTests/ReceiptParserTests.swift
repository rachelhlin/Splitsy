import Foundation
import XCTest
@testable import SplitsyCore

final class ReceiptParserTests: XCTestCase {
    private func names(_ receipt: ParsedReceipt) -> [String] {
        receipt.items.map { $0.name.lowercased() }
    }

    func testMorningGloryRows() {
        let receipt = ReceiptParser.parse([
            "Server: BAR 0", "Check #241", "Table B24  11/1/25 1:01 PM",
            "1 N/A Belini  $9.00",
            "2 Souffle Pancakes  $34.00",
            "Berries & Cream $  $12.00",
            "1 Steak N Egg  $26.00",
            "Surcharge (4.00%)  $3.24",
            "Subtotal  $84.24", "Tax  $6.53", "Total  $90.77",
        ])
        XCTAssertEqual(names(receipt), ["n/a belini", "souffle pancakes", "berries & cream", "steak n egg", "surcharge (4.00%)"])
        XCTAssertEqual(receipt.items.map(\.price), [9, 34, 12, 26, Decimal(string: "3.24")!])
        XCTAssertEqual(receipt.subtotal, Decimal(string: "84.24"))
        XCTAssertEqual(receipt.tax, Decimal(string: "6.53"))
        XCTAssertEqual(receipt.total, Decimal(string: "90.77"))
    }

    // these used to get dropped
    func testFoodNamesContainingKeywordsAreKept() {
        let receipt = ReceiptParser.parse([
            "VEGETABLE SOUP  7.50", "CASHEW CHICKEN  16.25", "CARDAMOM LATTE  5.75",
            "TIPSY SHRIMP  17.75", "TAXI SPECIAL  9.00", "TOTALLY VEGAN BOWL  12.00",
        ])
        XCTAssertEqual(receipt.items.count, 6)
        XCTAssertNil(receipt.tax)
        XCTAssertNil(receipt.total)
    }

    func testPaymentAndHeaderLinesAreSkipped() {
        let receipt = ReceiptParser.parse([
            "Table 12  4.00", "VISA ****1234  43.46", "CHANGE  0.00", "Tip  8.00",
            "Order # 55  1.00", "Balance  43.46", "Credit Card  43.46",
        ])
        XCTAssertTrue(receipt.items.isEmpty)
    }

    func testTotalsInTheirManyForms() {
        let receipt = ReceiptParser.parse(["Sub-Total  20.00", "TAX1  1.00", "TAX2  0.50", "Balance Due  21.50"])
        XCTAssertEqual(receipt.subtotal, 20)
        XCTAssertEqual(receipt.tax, Decimal(string: "1.5"))
        XCTAssertEqual(receipt.total, Decimal(string: "21.5"))
    }

    func testDiscountsTaxFlagsAndCommas() {
        let receipt = ReceiptParser.parse(["COUPON  3.00-", "HAPPY HOUR DISC  -2.00", "BURGER  12.99 T", "CROISSANT  4,50"])
        XCTAssertEqual(receipt.items.map(\.price), [-3, -2, Decimal(string: "12.99")!, Decimal(string: "4.5")!])
    }

    func testQuantitiesAndUnitPriceLines() {
        let receipt = ReceiptParser.parse(["2 IPA  16.00", "2 @ 8.00", "3x Taco  9.00", "FREE REFILL  0.00"])
        XCTAssertEqual(names(receipt), ["ipa", "taco"])
    }
}
