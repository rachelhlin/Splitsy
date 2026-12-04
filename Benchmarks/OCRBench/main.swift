// OCR benchmark. macOS only (Vision). See Benchmarks/README.md.
//
//   swift run -c release ocr-bench
//   swift run -c release ocr-bench --rescan https://<you>.vercel.app/api/rescan \
//       --input-price 3 --output-price 15 --max-calls 10 --yes
// The cloud stage costs money, so it only runs with --yes.
import Foundation

#if canImport(Vision)
import CoreGraphics
import ImageIO
import SplitsyCore

struct Truth: Decodable {
    struct Item: Decodable { var name: String; var price: String }
    var items: [Item]
    var subtotal: String
    var tiltDegrees: Double
}

struct Reading {
    var items: [(name: String, cents: Int)]
    var subtotalCents: Int?
    var seconds: Double
    var tokens = (input: 0, output: 0)
    var model: String? = nil
}

struct Score: Encodable {
    var receipt: String
    var stage: String
    var tiltDegrees: Double
    var itemsFound: Int
    var itemsTotal: Int
    var pricesRight: Int
    var exact: Bool
    var reconciled: Bool
    var seconds: Double
    var inputTokens: Int
    var outputTokens: Int
    var error: String? = nil
}

func cents(_ text: String) -> Int {
    NSDecimalNumber(string: text).multiplying(by: 100).rounding(accordingToBehavior: nil).intValue
}

func cents(_ value: Decimal) -> Int {
    NSDecimalNumber(decimal: value).multiplying(by: 100).rounding(accordingToBehavior: nil).intValue
}

// ignore case and punctuation
func normalize(_ s: String) -> String {
    String(s.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) })
}

func similarity(_ a: String, _ b: String) -> Double {
    let a = Array(normalize(a)), b = Array(normalize(b))
    if a.isEmpty || b.isEmpty { return a == b ? 1 : 0 }
    var previous = Array(0...b.count)
    for i in 1...a.count {
        var current = [i] + Array(repeating: 0, count: b.count)
        for j in 1...b.count {
            current[j] = min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
        }
        previous = current
    }
    return 1 - Double(previous[b.count]) / Double(max(a.count, b.count))
}

func score(_ reading: Reading, truth: Truth, receipt: String, stage: String) -> Score {
    var unused = Array(reading.items.indices)
    var found = 0, pricesRight = 0
    for item in truth.items {
        // 75% similar is close enough, allows for OCR typos
        guard let best = unused.max(by: { similarity(reading.items[$0].name, item.name) < similarity(reading.items[$1].name, item.name) }),
              similarity(reading.items[best].name, item.name) >= 0.75 else { continue }
        unused.removeAll { $0 == best }
        found += 1
        if reading.items[best].cents == cents(item.price) { pricesRight += 1 }
    }
    let sum = reading.items.reduce(0) { $0 + $1.cents }
    return Score(
        receipt: receipt, stage: stage, tiltDegrees: truth.tiltDegrees,
        itemsFound: found, itemsTotal: truth.items.count, pricesRight: pricesRight,
        exact: found == truth.items.count && pricesRight == found && unused.isEmpty,
        reconciled: reading.subtotalCents.map { $0 == sum } ?? false,
        seconds: reading.seconds, inputTokens: reading.tokens.input, outputTokens: reading.tokens.output
    )
}

func onDevice(_ boxes: [TextBox], width: Double, height: Double, correctTilt: Bool, ocrSeconds: Double) -> Reading {
    let start = Date()
    let receipt = ReceiptParser.parse(RowGrouper.rows(from: boxes, imageWidth: width, imageHeight: height, correctTilt: correctTilt))
    return Reading(
        items: receipt.items.map { ($0.name, cents($0.price)) },
        subtotalCents: receipt.subtotal.map(cents),
        seconds: ocrSeconds + Date().timeIntervalSince(start)
    )
}

func cloud(imageData: Data, rows: [String], ocrSubtotal: Int?, url: URL, secret: String) async throws -> Reading {
    struct Response: Decodable {
        struct Item: Decodable { var name: String; var price: String }
        struct Stats: Decodable { var inputTokens: Int; var outputTokens: Int; var model: String? }
        var items: [Item]
        var subtotal: String?
        var stats: Stats
    }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.timeoutInterval = 90
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(secret, forHTTPHeaderField: "x-splitsy-secret")
    // same request the app sends
    var payload: [String: Any] = ["image": imageData.base64EncodedString(), "mediaType": "image/jpeg", "ocrRows": rows]
    if let ocrSubtotal { payload["ocrSubtotal"] = String(format: "%.2f", Double(ocrSubtotal) / 100) }
    request.httpBody = try JSONSerialization.data(withJSONObject: payload)
    let start = Date()
    let (data, response) = try await URLSession.shared.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        throw NSError(domain: "ocr-bench", code: status, userInfo: [NSLocalizedDescriptionKey: "HTTP \(status)"])
    }
    let body = try JSONDecoder().decode(Response.self, from: data)
    return Reading(
        items: body.items.map { ($0.name, cents($0.price)) },
        subtotalCents: body.subtotal.map(cents),
        seconds: Date().timeIntervalSince(start),
        tokens: (body.stats.inputTokens, body.stats.outputTokens),
        model: body.stats.model
    )
}

func value(after flag: String) -> String? {
    guard let i = CommandLine.arguments.firstIndex(of: flag), i + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[i + 1]
}

let folder = URL(fileURLWithPath: value(after: "--receipts") ?? "Benchmarks/receipts")
let rescanURL = value(after: "--rescan").flatMap(URL.init(string:))
let secret = value(after: "--secret") ?? ProcessInfo.processInfo.environment["SPLITSY_APP_SECRET"] ?? ""
// dollars per million tokens, only used to estimate cost
let inputPrice = value(after: "--input-price").flatMap(Double.init)
let outputPrice = value(after: "--output-price").flatMap(Double.init)
let maxCalls = value(after: "--max-calls").flatMap(Int.init) ?? 10

if rescanURL != nil && !CommandLine.arguments.contains("--yes") {
    print("""
    --rescan sends receipts that don't add up to your server, which calls Claude and costs money.
    At most \(maxCalls) calls (change with --max-calls). Add --yes to run it.
    """)
    exit(1)
}

let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
    .filter { $0.pathExtension == "jpg" }
    .sorted { $0.lastPathComponent < $1.lastPathComponent }
guard !files.isEmpty else {
    print("No receipts in \(folder.path). Run from the repo root, or pass --receipts <folder>.")
    exit(1)
}

var scores: [Score] = []
var calls = 0
var cloudModel: String?
for file in files {
    let name = file.deletingPathExtension().lastPathComponent
    let truth = try JSONDecoder().decode(Truth.self, from: Data(contentsOf: file.deletingPathExtension().appendingPathExtension("json")))
    let data = try Data(contentsOf: file)
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { continue }

    let ocrStart = Date()
    let boxes = try VisionOCR.recognize(image, orientation: .up).map { TextBox($0) }
    let ocrSeconds = Date().timeIntervalSince(ocrStart)
    let size = VisionOCR.uprightSize(of: image, orientation: .up)

    let baseline = onDevice(boxes, width: size.width, height: size.height, correctTilt: false, ocrSeconds: ocrSeconds)
    let tilted = onDevice(boxes, width: size.width, height: size.height, correctTilt: true, ocrSeconds: ocrSeconds)
    scores.append(score(baseline, truth: truth, receipt: name, stage: "1 Vision only"))
    let stage2 = score(tilted, truth: truth, receipt: name, stage: "2 + tilt correction")
    scores.append(stage2)

    // same as the app: only send receipts that don't reconcile
    if let rescanURL {
        if stage2.reconciled {
            scores.append(Score(receipt: name, stage: "3 + cloud when off", tiltDegrees: truth.tiltDegrees,
                                itemsFound: stage2.itemsFound, itemsTotal: stage2.itemsTotal, pricesRight: stage2.pricesRight,
                                exact: stage2.exact, reconciled: true, seconds: stage2.seconds, inputTokens: 0, outputTokens: 0))
        } else if calls < maxCalls {
            calls += 1
            let rows = RowGrouper.rows(from: boxes, imageWidth: size.width, imageHeight: size.height)
            do {
                var reading = try await cloud(imageData: data, rows: rows, ocrSubtotal: tilted.subtotalCents,
                                              url: rescanURL, secret: secret)
                reading.seconds += tilted.seconds
                cloudModel = reading.model ?? cloudModel
                scores.append(score(reading, truth: truth, receipt: name, stage: "3 + cloud when off"))
            } catch {
                // count it as a miss rather than losing the whole run
                var failed = stage2
                failed.stage = "3 + cloud when off"
                failed.exact = false
                failed.reconciled = false
                failed.error = error.localizedDescription
                scores.append(failed)
                print("\(name): cloud call failed (\(error.localizedDescription))")
            }
        } else {
            print("\(name): skipped cloud, hit --max-calls \(maxCalls)")
        }
    }
    print("\(name): done")
}

func pct(_ part: Int, _ whole: Int) -> String { whole == 0 ? "-" : String(format: "%.0f%%", 100 * Double(part) / Double(whole)) }

struct StageSummary: Encodable {
    var stage: String
    var receipts: Int
    var itemsFound: String
    var pricesRight: String
    var exactReceipts: Int
    var reconciled: Int
    var avgSeconds: Double
    var cloudCalls: Int
    var failedCalls: Int
    var inputTokens: Int
    var outputTokens: Int
    var estimatedCostUSD: Double?
}

var summaries: [StageSummary] = []
for stage in Array(Set(scores.map(\.stage))).sorted() {
    let rows = scores.filter { $0.stage == stage }
    let found = rows.reduce(0) { $0 + $1.itemsFound }, total = rows.reduce(0) { $0 + $1.itemsTotal }
    let prices = rows.reduce(0) { $0 + $1.pricesRight }
    let tokensIn = rows.reduce(0) { $0 + $1.inputTokens }, tokensOut = rows.reduce(0) { $0 + $1.outputTokens }
    var cost: Double?
    if let inputPrice, let outputPrice {
        cost = (Double(tokensIn) * inputPrice + Double(tokensOut) * outputPrice) / 1_000_000
    }
    summaries.append(StageSummary(
        stage: stage, receipts: rows.count, itemsFound: pct(found, total), pricesRight: pct(prices, found),
        exactReceipts: rows.filter(\.exact).count, reconciled: rows.filter(\.reconciled).count,
        avgSeconds: (rows.reduce(0) { $0 + $1.seconds } / Double(rows.count) * 100).rounded() / 100,
        cloudCalls: rows.filter { $0.inputTokens > 0 || $0.error != nil }.count,
        failedCalls: rows.filter { $0.error != nil }.count,
        inputTokens: tokensIn, outputTokens: tokensOut, estimatedCostUSD: cost
    ))
}

print("\n| Stage | Items found | Prices right | Exact receipts | Reconciled | Avg seconds | Claude calls | Tokens in/out | Est. cost |")
print("|---|---|---|---|---|---|---|---|---|")
for s in summaries {
    let cost = s.estimatedCostUSD.map { String(format: "$%.3f", $0) } ?? "-"
    print("| \(s.stage) | \(s.itemsFound) | \(s.pricesRight) | \(s.exactReceipts)/\(s.receipts) | \(s.reconciled)/\(s.receipts) | \(String(format: "%.2f", s.avgSeconds)) | \(s.cloudCalls) | \(s.inputTokens)/\(s.outputTokens) | \(cost) |")
}

func git(_ args: String...) -> String? {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
    process.arguments = args
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    guard (try? process.run()) != nil else { return nil }
    process.waitUntilExit()
    return String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
}

let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]

// per-receipt scores: gitignored, for digging into a bad run
let out = folder.deletingLastPathComponent().appendingPathComponent("results")
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let resultFile = out.appendingPathComponent("ocr-\(Int(Date().timeIntervalSince1970)).json")
try encoder.encode(scores).write(to: resultFile)

// summary: meant to be committed. No server URL, secret or receipt text in it.
struct Summary: Encodable {
    var date: String
    var commit: String?
    var macOS: String
    var receipts: Int
    var cloudModel: String?
    var pricesPerMillionTokens: [String: Double]?
    var stages: [StageSummary]
}
let date = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate])
let summary = Summary(
    date: date,
    commit: git("rev-parse", "--short", "HEAD"),
    macOS: ProcessInfo.processInfo.operatingSystemVersionString,
    receipts: files.count,
    cloudModel: cloudModel,
    pricesPerMillionTokens: inputPrice.flatMap { i in outputPrice.map { ["input": i, "output": $0] } },
    stages: summaries
)
let summaryFolder = folder.deletingLastPathComponent().appendingPathComponent("summaries")
try FileManager.default.createDirectory(at: summaryFolder, withIntermediateDirectories: true)
let summaryFile = summaryFolder.appendingPathComponent("ocr-\(date)\(rescanURL == nil ? "" : "-cloud").json")
try encoder.encode(summary).write(to: summaryFile)

print("\nPer-receipt results: \(resultFile.path)")
print("Summary to commit: \(summaryFile.path)")

#else
print("ocr-bench needs Apple Vision, so it only runs on macOS.")
#endif
