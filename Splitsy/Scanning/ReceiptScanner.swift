import UIKit
import Vision

enum ReceiptScanner {
    enum ScanError: LocalizedError {
        case unreadableImage
        var errorDescription: String? { "That image couldn't be read." }
    }

    // returns lines top to bottom, e.g. ["BURGER  12.99", "FRIES  4.50"]
    static func recognizeRows(in image: UIImage) async throws -> [String] {
        guard let cgImage = image.cgImage else { throw ScanError.unreadableImage }
        let orientation = CGImagePropertyOrientation(image.imageOrientation)

        // vision's coords are for the upright image, so swap w/h for sideways photos
        let isSideways = [.left, .right, .leftMirrored, .rightMirrored].contains(orientation)
        let imageSize = isSideways
            ? CGSize(width: cgImage.height, height: cgImage.width)
            : CGSize(width: cgImage.width, height: cgImage.height)

        // slow on full-res photos, keep it off main
        return try await Task.detached(priority: .userInitiated) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false  // receipts are mostly abbreviations
            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation)
            try handler.perform([request])
            return ReceiptScanner.groupIntoRows(request.results ?? [], imageSize: imageSize)
        }.value
    }

    // Vision gives separate boxes for "BURGER" and "12.99", so this joins boxes on the same line.
    // On a tilted photo the price sits lower than its name and ends up on the wrong row, so
    // estimate the tilt first and rotate everything level.
    nonisolated static func groupIntoRows(_ observations: [VNRecognizedTextObservation],
                                          imageSize: CGSize) -> [String] {
        // normalized -> pixels, otherwise the aspect ratio skews the angles
        func toPixels(_ p: CGPoint) -> CGPoint {
            CGPoint(x: p.x * imageSize.width, y: p.y * imageSize.height)
        }

        // tilt = median angle of the boxes' bottom edges
        let angles: [CGFloat] = observations.compactMap { observation in
            let left = toPixels(observation.bottomLeft)
            let right = toPixels(observation.bottomRight)
            guard right.x - left.x > 40 else { return nil }  // short boxes give noisy angles
            return atan2(right.y - left.y, right.x - left.x)
        }.sorted()
        let tilt = angles.isEmpty ? 0 : angles[angles.count / 2]

        // rotate level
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

        // group into rows (y points up in vision)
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
