import SwiftUI
import PhotosUI
import VisionKit

struct ItemsView: View {
    @Environment(Bill.self) private var bill
    @State private var photoItem: PhotosPickerItem?
    @State private var showingCamera = false
    @State private var isScanning = false
    @State private var errorMessage: String?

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
                if isScanning {
                    ProgressView("Reading receipt…")
                }
                if let errorMessage {
                    Text(errorMessage).foregroundStyle(.red)
                }
            }

            if let diff = bill.scanMismatch, let printed = bill.printedSubtotal {
                Section {
                    Label {
                        Text("Items add up to \(bill.subtotal, format: .usd), but the receipt says \(printed, format: .usd) (off by \(diff, format: .usd)). Check for a misread or missing item.")
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill")
                    }
                    .foregroundStyle(.orange)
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
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Splitsy")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("Clear", role: .destructive) { bill.reset() }
                    .disabled(bill.items.isEmpty && bill.people.isEmpty)
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Next") { PeopleView() }
                    .disabled(bill.items.isEmpty)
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
        defer { isScanning = false }

        do {
            var rows: [String] = []
            for page in pages {
                rows += try await ReceiptScanner.recognizeRows(in: page)
            }
            #if DEBUG
            print("OCR rows:\n" + rows.joined(separator: "\n"))
            #endif

            let receipt = ReceiptParser.parse(rows)
            if receipt.items.isEmpty {
                errorMessage = "Couldn't find any items. Try a flatter, brighter photo, or add them by hand."
            } else {
                bill.load(receipt)
            }
        } catch {
            errorMessage = "Scan failed: \(error.localizedDescription)"
        }
    }
}
