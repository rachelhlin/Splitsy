import Foundation

struct ParsedReceipt {
    struct Item {
        var name: String
        var price: Decimal
    }

    var items: [Item] = []
    var subtotal: Decimal?
    var tax: Decimal?
    var total: Decimal?
}

// OCR rows -> items, plus subtotal/tax/total for checking the scan
enum ReceiptParser {
    // price at the end of a line: 12.99, $12.99, 12,99, -3.00, 3.00-, maybe a tax flag (T/F)
    private static let priceAtEnd = try! NSRegularExpression(
        pattern: #"(-?)\$?\s?(\d{1,4}[.,]\d{2})(-?)\s*[A-Z]{0,2}\s*$"#
    )

    // leading quantity: "2 Beer", "2x Beer"
    private static let leadingQuantity = try! NSRegularExpression(
        pattern: #"^\d{1,2}\s*[xX@]?\s+(?=\D)"#
    )

    private static let skipWords = [
        "tip", "gratuity", "change", "cash", "visa", "mastercard", "amex", "discover",
        "card", "credit", "debit", "payment", "tender", "balance", "auth", "approval",
        "you saved", "savings", "server", "table", "guests", "check #", "order #",
    ]

    static func parse(_ rows: [String]) -> ParsedReceipt {
        var receipt = ParsedReceipt()

        for raw in rows {
            let row = raw.trimmingCharacters(in: .whitespaces)
            let ns = row as NSString
            guard let match = priceAtEnd.firstMatch(in: row, range: NSRange(location: 0, length: ns.length))
            else { continue }

            let digits = ns.substring(with: match.range(at: 2)).replacingOccurrences(of: ",", with: ".")
            guard var price = Decimal(string: digits) else { continue }
            let isNegative = match.range(at: 1).length > 0 || match.range(at: 3).length > 0
            if isNegative { price = -price }

            let label = ns.substring(to: match.range.location)
                .trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ".:-*$#")))
            let lower = label.lowercased()

            // check subtotal/tax before total ("subtotal" contains "total")
            if lower.contains("subtotal") || lower.contains("sub total") || lower.contains("sub-total") {
                receipt.subtotal = price
            } else if lower.contains("tax") {
                receipt.tax = (receipt.tax ?? 0) + price
            } else if lower.contains("total") || lower.contains("amount due") {
                if receipt.total == nil { receipt.total = price }
            } else if skipWords.contains(where: { lower.contains($0) }) {
                continue
            } else if price != 0, label.rangeOfCharacter(from: .letters) != nil {
                receipt.items.append(.init(name: cleanName(label), price: price))
            }
        }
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
