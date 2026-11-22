import UIKit
import Vision

enum ReceiptScanner {
    enum ScanError: LocalizedError {
        case unreadableImage
        var errorDescription: String? { "That image couldn't be read." }
    }

    /// Runs Apple Vision text recognition and returns the receipt as rows of text,
    /// top to bottom, e.g. ["BURGER  12.99", "FRIES  4.50", "SUBTOTAL  17.49"].
    static func recognizeRows(in image: UIImage) async throws -> [String] {
        guard let cgImage = image.cgImage else { throw ScanError.unreadableImage }
        let orientation = CGImagePropertyOrientation(image.imageOrientation)

        // Vision is slow on big photos, so keep it off the main thread.
        return try await Task.detached(priority: .userInitiated) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false  // item names are abbreviations, not words
            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation)
            try handler.perform([request])
            return ReceiptScanner.groupIntoRows(request.results ?? [])
        }.value
    }

    /// Vision returns separate boxes for "BURGER" and "12.99" when they're far apart,
    /// so pieces at the same height are joined back into one row, left to right.
    nonisolated static func groupIntoRows(_ observations: [VNRecognizedTextObservation]) -> [String] {
        let pieces: [(text: String, box: CGRect)] = observations.compactMap { observation in
            guard let text = observation.topCandidates(1).first?.string else { return nil }
            return (text, observation.boundingBox)
        }

        // Vision's origin is the bottom-left corner, so a higher midY is higher on the page.
        let topToBottom = pieces.sorted { $0.box.midY > $1.box.midY }

        var rows: [[(text: String, box: CGRect)]] = []
        for piece in topToBottom {
            if var row = rows.last {
                let rowMidY = row.reduce(CGFloat(0)) { $0 + $1.box.midY } / CGFloat(row.count)
                let rowHeight = row.map { $0.box.height }.max() ?? 0
                if abs(piece.box.midY - rowMidY) < min(piece.box.height, rowHeight) * 0.6 {
                    row.append(piece)
                    rows[rows.count - 1] = row
                    continue
                }
            }
            rows.append([piece])
        }

        return rows.map { row in
            row.sorted { $0.box.minX < $1.box.minX }
                .map { $0.text }
                .joined(separator: "  ")
        }
    }
}

extension CGImagePropertyOrientation {
    init(_ orientation: UIImage.Orientation) {
        switch orientation {
        case .up: self = .up
        case .down: self = .down
        case .left: self = .left
        case .right: self = .right
        case .upMirrored: self = .upMirrored
        case .downMirrored: self = .downMirrored
        case .leftMirrored: self = .leftMirrored
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}
