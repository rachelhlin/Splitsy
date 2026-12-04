// swift-tools-version:5.9
import PackageDescription

// Just the non-UI code, so it can run under `swift test` (and in CI on Linux).
// The app still builds these files through the Xcode project.
let package = Package(
    name: "SplitsyCore",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "ocr-bench", targets: ["ocr-bench"]),
    ],
    targets: [
        .target(
            name: "SplitsyCore",
            path: "Splitsy",
            exclude: [
                "Agent", "Views", "Assets.xcassets", "SplitsyApp.swift",
                "Models/Bill.swift", "Scanning/DocumentScanner.swift", "Scanning/ReceiptScanner.swift",
            ],
            sources: [
                "Models/SplitMath.swift", "Scanning/ReceiptParser.swift",
                "Scanning/RowGrouper.swift", "Scanning/VisionOCR.swift",
            ]
        ),
        .executableTarget(name: "ocr-bench", dependencies: ["SplitsyCore"], path: "Benchmarks/OCRBench"),
        .testTarget(name: "SplitsyCoreTests", dependencies: ["SplitsyCore"], path: "Tests/SplitsyCoreTests"),
    ]
)
