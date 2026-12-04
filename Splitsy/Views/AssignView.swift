import SwiftUI

struct AssignView: View {
    @Environment(Bill.self) private var bill
    @State private var agentWorking = false

    var body: some View {
        List {
            Section {
                Text("Tap who had each item. Tap more than one person to split it.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            ForEach(bill.items) { item in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(item.name.isEmpty ? "Item" : item.name).font(.headline)
                        Spacer()
                        Text(item.price, format: .usd).monospacedDigit()
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(bill.people) { person in
                                PersonChip(
                                    name: person.name,
                                    color: person.color,
                                    selected: item.assignees.contains(person.id)
                                ) {
                                    bill.toggle(person, on: item)
                                }
                            }
                            if bill.people.count > 1 {
                                PersonChip(
                                    name: "Everyone",
                                    color: .gray,
                                    selected: item.assignees.count == bill.people.count
                                ) {
                                    bill.toggleEveryone(on: item)
                                }
                            }
                        }
                    }
                    .disabled(agentWorking)
                }
                .padding(.vertical, 4)
            }
        }
        .navigationTitle("Who had what?")
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Divider()
                if !bill.unassignedItems.isEmpty {
                    let count = bill.unassignedItems.count
                    Text("Assign \(count) more \(count == 1 ? "item" : "items") to continue")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(.orange)
                        .padding(.top, 10)
                }
                AgentBar(isWorking: $agentWorking)
            }
            // solid, so list rows don't show through behind the label
            .background(.bar)
        }
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Next") { TaxTipView() }
                    .disabled(!bill.unassignedItems.isEmpty || agentWorking)
            }
        }
    }
}
