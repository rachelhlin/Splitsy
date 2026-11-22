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

/// Turns rows of OCR text ("BURGER   12.99") into line items, and picks out
/// the subtotal, tax and total so the app can check the scan against them.
enum ReceiptParser {
    /// A price at the end of a row: "12.99", "$12.99", "12,99", "-3.00", "3.00-",
    /// optionally followed by a tax flag such as "T" or "F".
    private static let priceAtEnd = try! NSRegularExpression(
        pattern: #"(-?)\$?\s?(\d{1,4}[.,]\d{2})(-?)\s*[A-Z]{0,2}\s*$"#
    )

    /// A quantity at the start of a row: "2 Beer", "2x Beer", "2 @ Beer".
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

            // Order matters: "subtotal" contains "total", and "total tax" is tax.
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
