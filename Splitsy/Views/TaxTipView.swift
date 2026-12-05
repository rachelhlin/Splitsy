import SwiftUI

struct TaxTipView: View {
    @Environment(Bill.self) private var bill
    private let presets: [Decimal] = [15, 18, 20, 25]

    // the assistant can set e.g. 22%
    private var tipOptions: [Decimal] {
        presets.contains(bill.tipPercent) ? presets : (presets + [bill.tipPercent]).sorted()
    }

    var body: some View {
        @Bindable var bill = bill

        Form {
            Section {
                LabeledContent("Tax") {
                    MoneyField(value: $bill.tax, label: "Tax")
                }
            } header: {
                Text("Tax")
            } footer: {
                if let printedTotal = bill.printedTotal {
                    Text("Receipt total: \(printedTotal, format: .usd)")
                }
            }

            Section {
                Toggle("Custom amount", isOn: $bill.usesCustomTip)
                if bill.usesCustomTip {
                    LabeledContent("Tip") {
                        MoneyField(value: $bill.customTip, label: "Tip")
                    }
                } else {
                    Picker("Tip", selection: $bill.tipPercent) {
                        ForEach(tipOptions, id: \.self) { percent in
                            Text("\(percent.formatted())%").tag(percent)
                        }
                    }
                    .pickerStyle(.segmented)
                    LabeledContent("Tip on \(bill.tippableSubtotal.formatted(.usd))") {
                        Text(bill.tip, format: .usd).monospacedDigit()
                    }
                }

                DisclosureGroup("Tip applies to \(bill.items.count - bill.itemsLeftOutOfTip.count) of \(bill.items.count) items") {
                    ForEach(bill.items) { item in
                        Toggle(isOn: Binding(
                            get: { !item.excludedFromTip },
                            set: { _ in bill.toggleTip(on: item) }
                        )) {
                            LabeledContent(item.name.isEmpty ? "Item" : item.name) {
                                Text(item.price, format: .usd).monospacedDigit()
                            }
                        }
                    }
                }
            } header: {
                Text("Tip")
            } footer: {
                if let gratuity = bill.receiptGratuity, bill.usesCustomTip {
                    Text("The receipt already includes \(gratuity, format: .usd) for gratuity or service, so that's the tip.")
                } else if !bill.itemsLeftOutOfTip.isEmpty {
                    Text("Nobody pays tip on items that are switched off.")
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
        .keyboardDoneButton()
        .navigationTitle("Tax & tip")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Split") { SummaryView() }
            }
        }
    }
}
