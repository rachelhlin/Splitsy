#if canImport(Vision)
import CoreGraphics
import ImageIO
import Vision

// shared by the app and the benchmark
public enum VisionOCR {
    // tuples so it can come back from a detached task
    public typealias RawBox = (text: String, topLeft: CGPoint, topRight: CGPoint, bottomLeft: CGPoint, bottomRight: CGPoint)

    nonisolated public static func recognize(_ image: CGImage, orientation: CGImagePropertyOrientation) throws -> [RawBox] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false  // receipts are mostly abbreviations
        let handler = VNImageRequestHandler(cgImage: image, orientation: orientation)
        try handler.perform([request])
        return (request.results ?? []).compactMap { observation in
            guard let text = observation.topCandidates(1).first?.string else { return nil }
            return (text, observation.topLeft, observation.topRight, observation.bottomLeft, observation.bottomRight)
        }
    }

    // vision's coords are for the upright image, so swap w/h for sideways photos
    nonisolated public static func uprightSize(of image: CGImage, orientation: CGImagePropertyOrientation) -> (width: Double, height: Double) {
        let sideways = [.left, .right, .leftMirrored, .rightMirrored].contains(orientation)
        return sideways
            ? (Double(image.height), Double(image.width))
            : (Double(image.width), Double(image.height))
    }
}

extension TextBox {
    public init(_ raw: VisionOCR.RawBox) {
        func point(_ p: CGPoint) -> Point { Point(x: Double(p.x), y: Double(p.y)) }
        self.init(
            text: raw.text,
            topLeft: point(raw.topLeft),
            topRight: point(raw.topRight),
            bottomLeft: point(raw.bottomLeft),
            bottomRight: point(raw.bottomRight)
        )
    }
}
#endif
