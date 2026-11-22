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

        // Vision's coordinates are for the upright image, so swap width and height
        // when the photo is stored sideways (common for iPhone photos).
        let isSideways = [.left, .right, .leftMirrored, .rightMirrored].contains(orientation)
        let imageSize = isSideways
            ? CGSize(width: cgImage.height, height: cgImage.width)
            : CGSize(width: cgImage.width, height: cgImage.height)

        // Vision is slow on big photos, so keep it off the main thread.
        return try await Task.detached(priority: .userInitiated) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false  // item names are abbreviations, not words
            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation)
            try handler.perform([request])
            return ReceiptScanner.groupIntoRows(request.results ?? [], imageSize: imageSize)
        }.value
    }

    /// Vision returns "BURGER" and "12.99" as separate pieces when they're far apart,
    /// so pieces on the same printed line are joined back into one row, left to right.
    ///
    /// Receipts are rarely photographed perfectly straight. On a tilted receipt the
    /// price sits lower than its item name, so first we measure the tilt from the
    /// angle of the text boxes and rotate everything level before grouping.
    nonisolated static func groupIntoRows(_ observations: [VNRecognizedTextObservation],
                                          imageSize: CGSize) -> [String] {
        // Vision uses 0–1 coordinates; convert to pixels so angles are real angles.
        func toPixels(_ p: CGPoint) -> CGPoint {
            CGPoint(x: p.x * imageSize.width, y: p.y * imageSize.height)
        }

        // 1. Estimate the tilt: the median slope of each text box's bottom edge.
        let angles: [CGFloat] = observations.compactMap { observation in
            let left = toPixels(observation.bottomLeft)
            let right = toPixels(observation.bottomRight)
            guard right.x - left.x > 40 else { return nil }  // too short to measure reliably
            return atan2(right.y - left.y, right.x - left.x)
        }.sorted()
        let tilt = angles.isEmpty ? 0 : angles[angles.count / 2]

        // 2. Rotate every box by the opposite angle so printed lines become level.
        let cosine = cos(-tilt), sine = sin(-tilt)
        func level(_ p: CGPoint) -> CGPoint {
            let q = toPixels(p)
            return CGPoint(x: q.x * cosine - q.y * sine, y: q.x * sine + q.y * cosine)
        }

        let pieces: [(text: String, minX: CGFloat, midY: CGFloat, height: CGFloat)] =
            observations.compactMap { observation in
                guard let text = observation.topCandidates(1).first?.string else { return nil }
                let bl = level(observation.bottomLeft), br = level(observation.bottomRight)
                let tl = level(observation.topLeft), tr = level(observation.topRight)
                let midY = (bl.y + br.y + tl.y + tr.y) / 4
                let height = abs(((tl.y - bl.y) + (tr.y - br.y)) / 2)
                return (text, min(bl.x, tl.x), midY, max(height, 1))
            }

        // 3. Group pieces into rows, top to bottom. (Vision's y axis points up.)
        let topToBottom = pieces.sorted { $0.midY > $1.midY }
        var rows: [[(text: String, minX: CGFloat, midY: CGFloat, height: CGFloat)]] = []
        for piece in topToBottom {
            if var row = rows.last {
                let rowMidY = row.reduce(CGFloat(0)) { $0 + $1.midY } / CGFloat(row.count)
                let rowHeight = row.map { $0.height }.max() ?? 0
                if abs(piece.midY - rowMidY) < min(piece.height, rowHeight) * 0.6 {
                    row.append(piece)
                    rows[rows.count - 1] = row
                    continue
                }
            }
            rows.append([piece])
        }

        return rows.map { row in
            row.sorted { $0.minX < $1.minX }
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
