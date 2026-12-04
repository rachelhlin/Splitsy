import SwiftUI

struct SummaryView: View {
    @Environment(Bill.self) private var bill
    @State private var confirmingNewBill = false

    var body: some View {
        let shares = bill.shares()

        List {
            // still flag an unresolved scan mismatch here
            if let diff = bill.scanMismatch, let printed = bill.printedSubtotal {
                Section {
                    Label {
                        Text("The items don't match the receipt's subtotal of \(printed, format: .usd) (off by \(diff, format: .usd)). Check the items before anyone pays.")
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill")
                    }
                    .foregroundStyle(.orange)
                }
            }

            if !bill.unassignedItems.isEmpty {
                Section {
                    Label {
                        Text("\(bill.unassignedItems.count) item(s) aren't assigned to anyone. \(bill.unassignedTotal, format: .usd) of the bill, with its tax and tip, isn't in anyone's total yet.")
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill")
                    }
                    .foregroundStyle(.orange)
                }
            }

            ForEach(shares) { share in
                Section {
                    DisclosureGroup {
                        ForEach(share.lines) { line in
                            LabeledContent(line.name) {
                                Text(line.amount, format: .usd).monospacedDigit()
                            }
                        }
                        LabeledContent("Tax") { Text(share.tax, format: .usd).monospacedDigit() }
                        LabeledContent("Tip") { Text(share.tip, format: .usd).monospacedDigit() }
                    } label: {
                        HStack {
                            Circle().fill(share.person.color).frame(width: 12, height: 12)
                                .accessibilityHidden(true)
                            Text(share.person.name).font(.headline)
                            Spacer()
                            Text(share.total, format: .usd).font(.headline).monospacedDigit()
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }

            Section {
                LabeledContent("Bill total") {
                    Text(bill.grandTotal, format: .usd).monospacedDigit()
                }
            } footer: {
                if !bill.itemsLeftOutOfTip.isEmpty {
                    Text("No tip on: \(bill.itemsLeftOutOfTip.map(\.name).joined(separator: ", "))")
                }
            }
        }
        .navigationTitle("Who owes what")
        .safeAreaInset(edge: .bottom) {
            Button {
                confirmingNewBill = true
            } label: {
                Text("Done").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .padding()
        }
        .confirmationDialog("Start a new bill?", isPresented: $confirmingNewBill, titleVisibility: .visible) {
            Button("Start a new bill", role: .destructive) { bill.reset() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This clears the items and people. Share the totals first if you need them.")
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: summaryText(shares))
            }
        }
    }

    private func summaryText(_ shares: [PersonShare]) -> String {
        shares.map { share in
            let items = share.lines.map(\.name).joined(separator: ", ")
            return "\(share.person.name): \(share.total.formatted(.usd))" + (items.isEmpty ? "" : " (\(items))")
        }
        .joined(separator: "\n")
    }
}
