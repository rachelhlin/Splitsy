import SwiftUI

struct SummaryView: View {
    @Environment(Bill.self) private var bill

    var body: some View {
        let shares = bill.shares()

        List {
            if !bill.unassignedItems.isEmpty {
                Section {
                    Label {
                        Text("\(bill.unassignedItems.count) item(s) aren't assigned to anyone, so they're not in anyone's total.")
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
                            Text(share.person.name).font(.headline)
                            Spacer()
                            Text(share.total, format: .usd).font(.headline).monospacedDigit()
                        }
                    }
                }
            }

            Section {
                LabeledContent("Bill total") {
                    Text(bill.grandTotal, format: .usd).monospacedDigit()
                }
            }
        }
        .navigationTitle("Who owes what")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: summaryText(shares))
            }
        }
    }

    /// Plain-text version for pasting into the group chat.
    private func summaryText(_ shares: [PersonShare]) -> String {
        shares.map { share in
            let items = share.lines.map(\.name).joined(separator: ", ")
            return "\(share.person.name): \(share.total.formatted(.usd))" + (items.isEmpty ? "" : " (\(items))")
        }
        .joined(separator: "\n")
    }
}
