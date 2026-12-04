import SwiftUI
import PhotosUI
import VisionKit

struct ItemsView: View {
    @Environment(Bill.self) private var bill
    @State private var photoItem: PhotosPickerItem?
    @State private var showingCamera = false
    @State private var isScanning = false
    @State private var errorMessage: String?

    // kept so we can send the photo to Claude if the totals don't match
    @State private var lastPages: [UIImage] = []
    @State private var lastRows: [String] = []
    @State private var isFixing = false
    @State private var fixNote: String?
    @State private var receiptBeforeFix: ParsedReceipt?

    // ask before uploading unless they picked "always"
    @AppStorage("autoRescan") private var autoRescan = false
    @State private var askingToUpload = false

    var body: some View {
        @Bindable var bill = bill

        List {
            Section {
                HStack {
                    if VNDocumentCameraViewController.isSupported {
                        Button {
                            showingCamera = true
                        } label: {
                            Label("Scan receipt", systemImage: "doc.viewfinder")
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    PhotosPicker(selection: $photoItem, matching: .images) {
                        Label("From photos", systemImage: "photo")
                    }
                    .buttonStyle(.bordered)
                }
                .disabled(isScanning || isFixing)

                if isScanning {
                    ProgressView("Reading receipt…")
                }
                if isFixing {
                    ProgressView("Numbers don't add up. Double-checking with AI…")
                }
                if let errorMessage {
                    Text(errorMessage).foregroundStyle(.red)
                }
            }

            if let fixNote {
                Section {
                    HStack(alignment: .top) {
                        Label(fixNote, systemImage: "sparkles")
                            .font(.subheadline)
                        Spacer()
                        if receiptBeforeFix != nil {
                            Button("Undo", action: undoFix)
                                .font(.subheadline.weight(.semibold))
                                .buttonStyle(.borderless)
                        }
                    }
                }
            }

            if let diff = bill.scanMismatch, let printed = bill.printedSubtotal, !isFixing {
                Section {
                    Label {
                        Text("Items add up to \(bill.subtotal, format: .usd), but the receipt says \(printed, format: .usd) (off by \(diff, format: .usd)). Check for a misread or missing item.")
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill")
                    }
                    .foregroundStyle(.orange)

                    if !lastPages.isEmpty {
                        Button("Re-read with AI", systemImage: "sparkles", action: requestFix)
                    }
                }
            }

            if bill.items.isEmpty && !isScanning && !isFixing {
                Section {
                    Text("Scan a receipt or add items by hand. Splitting works offline; only the AI features need a connection.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }

            Section("Items") {
                ForEach($bill.items) { $item in
                    HStack {
                        TextField("Item", text: $item.name)
                        MoneyField(value: $item.price)
                            .frame(width: 90)
                    }
                }
                .onDelete { bill.items.remove(atOffsets: $0) }

                Button("Add item", systemImage: "plus") {
                    bill.items.append(LineItem(name: "", price: 0))
                }
            }

            Section {
                LabeledContent("Subtotal") {
                    Text(bill.subtotal, format: .usd).monospacedDigit()
                }
            }

            Section {
                Toggle("Re-read with AI automatically", isOn: $autoRescan)
            } footer: {
                Text("Receipts are read on your iPhone. A photo is only sent to Splitsy's server and Anthropic's Claude when the totals don't match, and only if you allow it. Splitsy doesn't keep the photo.")
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .keyboardDoneButton()
        .confirmationDialog("Re-read this receipt with AI?", isPresented: $askingToUpload, titleVisibility: .visible) {
            Button("Send photo") { Task { await fixWithAI() } }
            Button("Always send when totals don't match") {
                autoRescan = true
                Task { await fixWithAI() }
            }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("\(bill.items.isEmpty ? "No items were found on your phone." : "The items don't add up to the printed subtotal.") Splitsy can send the photo to its server, which asks Anthropic's Claude to read it. Splitsy doesn't keep the photo.")
        }
        .navigationTitle("Splitsy")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("Clear", role: .destructive) {
                    bill.reset()
                    lastPages = []
                    lastRows = []
                    fixNote = nil
                    receiptBeforeFix = nil
                }
                .disabled(bill.items.isEmpty && bill.people.isEmpty)
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Next") { PeopleView() }
                    .disabled(bill.items.isEmpty || isFixing)
            }
        }
        .fullScreenCover(isPresented: $showingCamera) {
            DocumentScanner { pages in
                showingCamera = false
                Task { await scan(pages) }
            } onCancel: {
                showingCamera = false
            }
            .ignoresSafeArea()
        }
        .onChange(of: photoItem) { _, newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self),
                   let image = UIImage(data: data) {
                    await scan([image])
                } else {
                    errorMessage = "Couldn't open that photo."
                }
                photoItem = nil
            }
        }
    }

    private func scan(_ pages: [UIImage]) async {
        isScanning = true
        errorMessage = nil
        fixNote = nil
        receiptBeforeFix = nil

        var rows: [String] = []
        do {
            for page in pages {
                rows += try await ReceiptScanner.recognizeRows(in: page)
            }
        } catch {
            isScanning = false
            errorMessage = "Scan failed: \(error.localizedDescription)"
            return
        }
        #if DEBUG
        print("OCR rows:\n" + rows.joined(separator: "\n"))
        #endif

        lastPages = pages
        lastRows = rows
        let receipt = ReceiptParser.parse(rows)
        bill.load(receipt)
        isScanning = false

        // nothing found or totals don't match
        if receipt.items.isEmpty || bill.scanMismatch != nil {
            if autoRescan {
                await fixWithAI()
            } else {
                askingToUpload = true
            }
        }
    }

    private func requestFix() {
        if autoRescan {
            Task { await fixWithAI() }
        } else {
            askingToUpload = true
        }
    }

    private func fixWithAI() async {
        guard !lastPages.isEmpty else { return }
        isFixing = true
        errorMessage = nil
        defer { isFixing = false }

        let before = currentReceipt()
        do {
            let result = try await ReceiptFixer.fix(pages: lastPages, ocrRows: lastRows)
            guard !result.receipt.items.isEmpty else {
                errorMessage = "AI couldn't find any items either. Add them by hand."
                return
            }
            // keep OCR's subtotal if Claude didn't find one, or the mismatch warning disappears
            var fixed = result.receipt
            fixed.subtotal = fixed.subtotal ?? before.subtotal
            fixed.total = fixed.total ?? before.total
            receiptBeforeFix = before
            withAnimation { bill.load(fixed) }

            if result.verified {
                let retries = result.attempts > 1 ? " (it took \(result.attempts) tries to get it right)" : ""
                fixNote = "AI re-read the receipt. The items now match the subtotal\(retries)."
            } else if let diff = bill.scanMismatch {
                fixNote = "AI re-read the receipt, but the items are still off by \(diff.formatted(.usd)). Fix them below before splitting."
            } else if fixed.subtotal == nil {
                fixNote = "AI re-read the receipt, but there's no subtotal printed to check against. Give the items a quick look."
            } else {
                fixNote = "AI re-read the receipt. The items now match the subtotal."
            }
        } catch {
            if before.items.isEmpty {
                errorMessage = "Couldn't find any items. Try a flatter, brighter photo, or add them by hand."
            } else {
                errorMessage = "Couldn't double-check with AI: \(error.localizedDescription)"
            }
        }
    }

    private func undoFix() {
        guard let previous = receiptBeforeFix else { return }
        withAnimation {
            bill.load(previous)
            receiptBeforeFix = nil
            fixNote = nil
        }
    }

    // snapshot for undo
    private func currentReceipt() -> ParsedReceipt {
        var receipt = ParsedReceipt()
        receipt.items = bill.items.map { ParsedReceipt.Item(name: $0.name, price: $0.price) }
        receipt.subtotal = bill.printedSubtotal
        receipt.tax = bill.tax
        receipt.total = bill.printedTotal
        return receipt
    }
}
