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
            VStack(spacing: 8) {
                if !bill.unassignedItems.isEmpty {
                    Text("Assign \(bill.unassignedItems.count) more item(s) to continue")
                        .font(.footnote.weight(.medium))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.orange.opacity(0.15), in: Capsule())
                        .foregroundStyle(.orange)
                }
                AgentBar(isWorking: $agentWorking)
            }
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
