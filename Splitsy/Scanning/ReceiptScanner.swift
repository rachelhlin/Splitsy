import UIKit

enum ReceiptScanner {
    enum ScanError: LocalizedError {
        case unreadableImage
        var errorDescription: String? { "That image couldn't be read." }
    }

    // returns lines top to bottom, e.g. ["BURGER  12.99", "FRIES  4.50"]
    static func recognizeRows(in image: UIImage) async throws -> [String] {
        guard let cgImage = image.cgImage else { throw ScanError.unreadableImage }
        let orientation = CGImagePropertyOrientation(image.imageOrientation)
        let size = VisionOCR.uprightSize(of: cgImage, orientation: orientation)

        // slow on full-res photos, keep it off main
        let raw = try await Task.detached(priority: .userInitiated) {
            try VisionOCR.recognize(cgImage, orientation: orientation)
        }.value

        return RowGrouper.rows(from: raw.map { TextBox($0) }, imageWidth: size.width, imageHeight: size.height)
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
