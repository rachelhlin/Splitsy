import Foundation
import XCTest
@testable import SplitsyCore

final class RowGrouperTests: XCTestCase {
    private let width = 1000.0
    private let height = 1500.0

    // fake receipt in pixels (y up), rotated around the center
    private func receipt(tiltDegrees: Double) -> [TextBox] {
        let lines = [("BURGER", "12.99"), ("FRIES", "4.50"), ("SHAKE", "6.00"), ("SALAD", "9.25"), ("SUBTOTAL", "32.74")]
        let angle = tiltDegrees * .pi / 180
        func box(_ text: String, x0: Double, x1: Double, y: Double) -> TextBox {
            func corner(_ x: Double, _ y: Double) -> TextBox.Point {
                let dx = x - width / 2, dy = y - height / 2
                let rx = dx * cos(angle) - dy * sin(angle) + width / 2
                let ry = dx * sin(angle) + dy * cos(angle) + height / 2
                return .init(x: rx / width, y: ry / height)
            }
            return TextBox(text: text, topLeft: corner(x0, y + 30), topRight: corner(x1, y + 30),
                           bottomLeft: corner(x0, y), bottomRight: corner(x1, y))
        }
        return lines.enumerated().flatMap { i, line in
            let y = 1100 - Double(i) * 60
            return [box(line.0, x0: 100, x1: 400, y: y), box(line.1, x0: 760, x1: 860, y: y)]
        }
    }

    private let expected = ["BURGER  12.99", "FRIES  4.50", "SHAKE  6.00", "SALAD  9.25", "SUBTOTAL  32.74"]

    func testStraightReceipt() {
        XCTAssertEqual(RowGrouper.rows(from: receipt(tiltDegrees: 0), imageWidth: width, imageHeight: height), expected)
    }

    func testTiltedBothWaysIsCorrected() {
        for tilt in [-8.0, -4.0, 4.0, 8.0] {
            let rows = RowGrouper.rows(from: receipt(tiltDegrees: tilt), imageWidth: width, imageHeight: height)
            XCTAssertEqual(rows, expected, "tilt \(tilt)°")
        }
    }

    // make sure the test actually needs the correction
    func testWithoutCorrectionPricesDrift() {
        let rows = RowGrouper.rows(from: receipt(tiltDegrees: -8), imageWidth: width, imageHeight: height, correctTilt: false)
        XCTAssertNotEqual(rows, expected)
    }

    func testEstimatedTiltIsCloseToTheTruth() {
        let tilt = RowGrouper.estimatedTilt(receipt(tiltDegrees: 6), imageWidth: width, imageHeight: height)
        XCTAssertEqual(tilt * 180 / .pi, 6, accuracy: 0.01)
    }
}
