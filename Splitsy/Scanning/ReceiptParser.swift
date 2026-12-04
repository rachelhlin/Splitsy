import Foundation

// public for the benchmark target
public struct ParsedReceipt {
    public struct Item {
        public var name: String
        public var price: Decimal

        public init(name: String, price: Decimal) {
            self.name = name
            self.price = price
        }
    }

    public var items: [Item] = []
    public var subtotal: Decimal?
    public var tax: Decimal?
    public var total: Decimal?
    // a gratuity or service charge the restaurant already added, between subtotal and total
    public var gratuity: Decimal?

    public init() {}
}

// OCR rows -> items, plus subtotal/tax/total for checking the scan
public enum ReceiptParser {
    // price at the end of a line: 12.99, $12.99, 1,234.56, 12,99, -3.00, 3.00-, (3.00),
    // maybe a tax flag (T/F)
    private static let priceAtEnd = try! NSRegularExpression(
        pattern: #"(-|\()?\$?\s?(\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,4}[.,]\d{2})\)?(-?)\s*[A-Z]{0,2}\s*$"#
    )

    // leading quantity: "2 Beer", "2x Beer"
    private static let leadingQuantity = try! NSRegularExpression(
        pattern: #"^\d{1,2}\s*[xX@]?\s+(?=\D)"#
    )

    // whole words, otherwise "Vegetable Soup" matches "table"
    private static let subtotalPattern = #"\bsub[\s-]?total\b"#
    private static let taxPattern = #"\btax(es)?\d*\b"#
    private static let totalPattern = #"\btotal\b|\bamount due\b|\bbalance due\b"#
    // only counted between the subtotal and the total, and not when it's a suggestion
    private static let gratuityPattern = #"\b(gratuity|grat|service charge|svc chg|tips?)\b"#
    private static let suggestionPattern = #"\bsuggest"#
    private static let skipPattern =
        #"\b(tips?|gratuity|change|cash|visa|mastercard|amex|discover|card|credit|debit|payment|tender|balance|auth|approval|you saved|savings|server|table|guests)\b|\b(check|order)\s*#"#

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }

    public static func parse(_ rows: [String]) -> ParsedReceipt {
        var receipt = ParsedReceipt()
        var sawSubtotal = false
        var sawSubtotalOrTax = false
        var gratuity: Decimal = 0

        for raw in rows {
            let row = raw.trimmingCharacters(in: .whitespaces)
            let ns = row as NSString
            guard let match = priceAtEnd.firstMatch(in: row, range: NSRange(location: 0, length: ns.length))
            else { continue }

            // "1,234.56" has a thousands comma, "4,50" uses the comma for cents
            let amount = ns.substring(with: match.range(at: 2))
            let digits = amount.contains(".")
                ? amount.replacingOccurrences(of: ",", with: "")
                : amount.replacingOccurrences(of: ",", with: ".")
            guard var price = Decimal(string: digits) else { continue }
            let isNegative = match.range(at: 1).length > 0 || match.range(at: 3).length > 0
            if isNegative { price = -price }

            let label = ns.substring(to: match.range.location)
                .trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ".:-*$#")))
            let lower = label.lowercased()

            // check subtotal/tax before total ("subtotal" contains "total")
            if matches(lower, subtotalPattern) {
                receipt.subtotal = price
                sawSubtotal = true
                sawSubtotalOrTax = true
            } else if matches(lower, taxPattern) {
                receipt.tax = (receipt.tax ?? 0) + price
                sawSubtotalOrTax = true
            } else if matches(lower, totalPattern) {
                if sawSubtotalOrTax {
                    // the bill's total. Anything after it is payment, change or suggested tips,
                    // which used to get added as items ("Apple Pay 43.10")
                    receipt.total = price
                    break
                }
                // e.g. "Food Total" above the subtotal; the real total comes later
                if receipt.total == nil { receipt.total = price }
            } else if sawSubtotal, matches(lower, gratuityPattern), !matches(lower, suggestionPattern) {
                gratuity += price
            } else if matches(lower, skipPattern) {
                continue
            } else if price != 0, label.rangeOfCharacter(from: .letters) != nil {
                receipt.items.append(.init(name: cleanName(label), price: price))
            }
        }
        receipt.gratuity = gratuity == 0 ? nil : gratuity
        return receipt
    }

    private static func cleanName(_ label: String) -> String {
        let ns = label as NSString
        let name = leadingQuantity.stringByReplacingMatches(
            in: label, range: NSRange(location: 0, length: ns.length), withTemplate: ""
        )
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        return String(trimmed.prefix(40)).capitalized
    }
}
