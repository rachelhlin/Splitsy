import UIKit

// keep in sync with server/lib/rescan.ts
struct RescanRequest: Codable {
    var image: String
    var mediaType: String
    var ocrRows: [String]
    // what the phone read, so Claude's reading can be checked against something independent
    var ocrSubtotal: String?
}

struct RescanResponse: Codable {
    struct Item: Codable {
        var name: String
        var price: String
    }

    var items: [Item]
    var subtotal: String?
    var tax: String?
    var total: String?
    // optional so the app still works against a server deployed before these were added,
    // which only sends `verified`
    var reconciled: Bool?
    var verified: Bool?
    var check: String?
    var claudeSubtotal: String?
    var attempts: Int
    var timedOut: Bool?
}

// Has Claude re-read the photo when OCR doesn't add up. The server checks the result
// against the printed subtotal and retries if it's off.
enum ReceiptFixer {
    // what the items were checked against (see server/lib/rescan.ts)
    enum Check: String {
        case matchesPhone = "matches-phone"
        case matchesClaude = "matches-claude"
        case readingsDisagree = "readings-disagree"
        case off
        case unchecked = "none"
    }

    struct Result {
        var receipt: ParsedReceipt
        var check: Check
        var claudeSubtotal: Decimal?
        var attempts: Int
        var timedOut: Bool
    }

    static func fix(pages: [UIImage], ocrRows: [String], ocrSubtotal: Decimal?) async throws -> Result {
        guard let jpeg = preparedImage(pages) else {
            throw AgentError.server("Couldn't prepare the receipt photo.")
        }
        let response = try await AgentClient.rescan(RescanRequest(
            image: jpeg.base64EncodedString(),
            mediaType: "image/jpeg",
            ocrRows: ocrRows,
            ocrSubtotal: ocrSubtotal?.moneyString
        ))

        var receipt = ParsedReceipt()
        receipt.items = response.items.compactMap { item in
            Decimal(string: item.price).map { ParsedReceipt.Item(name: item.name, price: $0) }
        }
        receipt.subtotal = response.subtotal.flatMap { Decimal(string: $0) }
        receipt.tax = response.tax.flatMap { Decimal(string: $0) }
        receipt.total = response.total.flatMap { Decimal(string: $0) }
        return Result(
            receipt: receipt,
            check: response.check.flatMap(Check.init(rawValue:))
                ?? ((response.reconciled ?? response.verified ?? false) ? .matchesClaude : .unchecked),
            claudeSubtotal: response.claudeSubtotal.flatMap { Decimal(string: $0) },
            attempts: response.attempts,
            timedOut: response.timedOut ?? false
        )
    }

    // stitch pages together, max 1568px on the long side
    private static func preparedImage(_ pages: [UIImage]) -> Data? {
        guard !pages.isEmpty else { return nil }
        let width = pages.map(\.size.width).max() ?? 0
        let height = pages.reduce(CGFloat(0)) { $0 + $1.size.height }
        guard width > 0, height > 0 else { return nil }

        let scale = min(1, 1568 / max(width, height))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width * scale, height: height * scale), format: format)
        let combined = renderer.image { _ in
            var y: CGFloat = 0
            for page in pages {
                let size = CGSize(width: page.size.width * scale, height: page.size.height * scale)
                page.draw(in: CGRect(origin: CGPoint(x: 0, y: y), size: size))
                y += size.height
            }
        }
        return combined.jpegData(compressionQuality: 0.8)
    }
}
