import SwiftUI

struct TaxTipView: View {
    @Environment(Bill.self) private var bill
    private let presets: [Decimal] = [15, 18, 20, 25]

    var body: some View {
        @Bindable var bill = bill

        Form {
            Section {
                LabeledContent("Tax") {
                    MoneyField(value: $bill.tax)
                }
            } header: {
                Text("Tax")
            } footer: {
                if let printedTotal = bill.printedTotal {
                    Text("Receipt total: \(printedTotal, format: .usd)")
                }
            }

            Section("Tip") {
                Toggle("Custom amount", isOn: $bill.usesCustomTip)
                if bill.usesCustomTip {
                    LabeledContent("Tip") {
                        MoneyField(value: $bill.customTip)
                    }
                } else {
                    Picker("Tip", selection: $bill.tipPercent) {
                        ForEach(presets, id: \.self) { percent in
                            Text("\(percent.formatted())%").tag(percent)
                        }
                    }
                    .pickerStyle(.segmented)
                    LabeledContent("Tip on \(bill.subtotal.formatted(.usd))") {
                        Text(bill.tip, format: .usd).monospacedDigit()
                    }
                }
            }

            Section {
                LabeledContent("Subtotal") { Text(bill.subtotal, format: .usd).monospacedDigit() }
                LabeledContent("Tax") { Text(bill.tax, format: .usd).monospacedDigit() }
                LabeledContent("Tip") { Text(bill.tip, format: .usd).monospacedDigit() }
                LabeledContent {
                    Text(bill.grandTotal, format: .usd).monospacedDigit().bold()
                } label: {
                    Text("Total").bold()
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Tax & tip")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Split") { SummaryView() }
            }
        }
    }
}
