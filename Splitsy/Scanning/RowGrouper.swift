import Foundation

// normalized coords, y up (same as Vision)
public struct TextBox: Equatable {
    public struct Point: Equatable {
        public var x: Double
        public var y: Double

        public init(x: Double, y: Double) {
            self.x = x
            self.y = y
        }
    }

    public var text: String
    public var topLeft: Point
    public var topRight: Point
    public var bottomLeft: Point
    public var bottomRight: Point

    public init(text: String, topLeft: Point, topRight: Point, bottomLeft: Point, bottomRight: Point) {
        self.text = text
        self.topLeft = topLeft
        self.topRight = topRight
        self.bottomLeft = bottomLeft
        self.bottomRight = bottomRight
    }
}

// Joins Vision's text boxes into lines ("BURGER" and "12.99" come back separately).
// Levels everything first, since on a tilted photo prices end up a line too low.
public enum RowGrouper {
    // returns lines top to bottom, e.g. ["BURGER  12.99", "FRIES  4.50"]
    public static func rows(from boxes: [TextBox], imageWidth: Double, imageHeight: Double, correctTilt: Bool = true) -> [String] {
        // normalized -> pixels, otherwise the aspect ratio skews the angles
        func toPixels(_ p: TextBox.Point) -> TextBox.Point {
            .init(x: p.x * imageWidth, y: p.y * imageHeight)
        }

        let tilt = correctTilt ? estimatedTilt(boxes, imageWidth: imageWidth, imageHeight: imageHeight) : 0
        let cosine = cos(-tilt), sine = sin(-tilt)
        func level(_ p: TextBox.Point) -> TextBox.Point {
            let q = toPixels(p)
            return .init(x: q.x * cosine - q.y * sine, y: q.x * sine + q.y * cosine)
        }

        let pieces: [(text: String, minX: Double, midY: Double, height: Double)] = boxes.map { box in
            let bl = level(box.bottomLeft), br = level(box.bottomRight)
            let tl = level(box.topLeft), tr = level(box.topRight)
            let midY = (bl.y + br.y + tl.y + tr.y) / 4
            let height = abs(((tl.y - bl.y) + (tr.y - br.y)) / 2)
            return (box.text, min(bl.x, tl.x), midY, max(height, 1))
        }

        // group into rows (y points up)
        let topToBottom = pieces.sorted { $0.midY > $1.midY }
        var rows: [[(text: String, minX: Double, midY: Double, height: Double)]] = []
        for piece in topToBottom {
            if var row = rows.last {
                let rowMidY = row.reduce(0) { $0 + $1.midY } / Double(row.count)
                let rowHeight = row.map(\.height).max() ?? 0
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
                .map(\.text)
                .joined(separator: "  ")
        }
    }

    // tilt = median angle of the boxes' bottom edges, in radians
    public static func estimatedTilt(_ boxes: [TextBox], imageWidth: Double, imageHeight: Double) -> Double {
        let angles: [Double] = boxes.compactMap { box in
            let left = TextBox.Point(x: box.bottomLeft.x * imageWidth, y: box.bottomLeft.y * imageHeight)
            let right = TextBox.Point(x: box.bottomRight.x * imageWidth, y: box.bottomRight.y * imageHeight)
            guard right.x - left.x > 40 else { return nil }  // short boxes give noisy angles
            return atan2(right.y - left.y, right.x - left.x)
        }.sorted()
        return angles.isEmpty ? 0 : angles[angles.count / 2]
    }
}
