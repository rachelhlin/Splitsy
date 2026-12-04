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

    // regression: read as $234.56, and the subtotal the same way, so nothing looked wrong
    func testThousandsSeparators() {
        let receipt = ReceiptParser.parse(["Catering Tray  1,234.56", "Subtotal  1,234.56", "Tax  95.68", "Total  $1,330.24"])
        XCTAssertEqual(names(receipt), ["catering tray"])
        XCTAssertEqual(receipt.items.map(\.price), [Decimal(string: "1234.56")!])
        XCTAssertEqual(receipt.subtotal, Decimal(string: "1234.56"))
        XCTAssertEqual(receipt.total, Decimal(string: "1330.24"))
    }

    func testDiscountsInParentheses() {
        let receipt = ReceiptParser.parse(["Burger  12.00", "Happy Hour  (2.00)", "Coupon  ($1.50)", "Surcharge (4.00%)  $3.24"])
        XCTAssertEqual(receipt.items.map(\.price), [12, -2, Decimal(string: "-1.5")!, Decimal(string: "3.24")!])
    }

    // regression: with no subtotal line nothing flagged these, so the bill came out too high
    func testPaymentLinesAfterTheTotalAreIgnored() {
        let receipt = ReceiptParser.parse([
            "Burger  5.00", "Fries  3.00", "Tax  0.62", "Total  8.62",
            "Apple Pay  8.62", "Amount Paid  8.62", "Tendered  10.00", "Change  1.38",
            "Suggested Tip:", "18%  $1.44", "20% Tip  1.60",
        ])
        XCTAssertEqual(names(receipt), ["burger", "fries"])
        XCTAssertEqual(receipt.total, Decimal(string: "8.62"))
        XCTAssertNil(receipt.gratuity)
    }

    func testCategoryTotalsAboveTheSubtotalDontEndTheReceipt() {
        let receipt = ReceiptParser.parse([
            "Burger  12.00", "Food Total  12.00", "IPA  8.00", "Bar Total  8.00",
            "Subtotal  20.00", "Tax  1.55", "Total  21.55",
        ])
        XCTAssertEqual(names(receipt), ["burger", "ipa"])
        XCTAssertEqual(receipt.total, Decimal(string: "21.55"))
    }

    // regression: a charged gratuity was skipped, then the app added its own 18% instead
    func testChargedGratuityAndServiceCharge() {
        let gratuity = ReceiptParser.parse(["Burger  40.00", "Pasta  44.24", "Subtotal  84.24", "Tax  6.53", "Gratuity 20%  16.85", "Total  107.62"])
        XCTAssertEqual(gratuity.items.count, 2)
        XCTAssertEqual(gratuity.gratuity, Decimal(string: "16.85"))

        // used to become an item, so the tip got charged twice
        let service = ReceiptParser.parse(["Burger  40.00", "Pasta  44.24", "Subtotal  84.24", "Service Charge 18%  15.16", "Tax  6.53", "Total  105.93"])
        XCTAssertEqual(names(service), ["burger", "pasta"])
        XCTAssertEqual(service.gratuity, Decimal(string: "15.16"))

        // a suggestion isn't charged, and a fee above the subtotal is part of it
        let other = ReceiptParser.parse(["Service Charge  5.00", "Burger  40.00", "Subtotal  45.00", "Suggested Gratuity 18%  8.10", "Tax  3.49", "Total  48.49"])
        XCTAssertEqual(names(other), ["service charge", "burger"])
        XCTAssertNil(other.gratuity)
    }
}
