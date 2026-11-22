import UIKit

// keep in sync with server/lib/rescan.ts
struct RescanRequest: Codable {
    var image: String
    var mediaType: String
    var ocrRows: [String]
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
    var verified: Bool
    var attempts: Int
}

// Has Claude re-read the photo when OCR doesn't add up. The server checks the result
// against the printed subtotal and retries if it's off.
enum ReceiptFixer {
    struct Result {
        var receipt: ParsedReceipt
        // items match the printed subtotal
        var verified: Bool
        var attempts: Int
    }

    static func fix(pages: [UIImage], ocrRows: [String]) async throws -> Result {
        guard let jpeg = preparedImage(pages) else {
            throw AgentError.server("Couldn't prepare the receipt photo.")
        }
        let response = try await AgentClient.rescan(RescanRequest(
            image: jpeg.base64EncodedString(),
            mediaType: "image/jpeg",
            ocrRows: ocrRows
        ))

        var receipt = ParsedReceipt()
        receipt.items = response.items.compactMap { item in
            Decimal(string: item.price).map { ParsedReceipt.Item(name: item.name, price: $0) }
        }
        receipt.subtotal = response.subtotal.flatMap { Decimal(string: $0) }
        receipt.tax = response.tax.flatMap { Decimal(string: $0) }
        receipt.total = response.total.flatMap { Decimal(string: $0) }
        return Result(receipt: receipt, verified: response.verified, attempts: response.attempts)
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
