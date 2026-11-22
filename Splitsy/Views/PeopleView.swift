import SwiftUI

struct PeopleView: View {
    @Environment(Bill.self) private var bill
    @State private var newName = ""
    @FocusState private var nameFieldFocused: Bool

    var body: some View {
        List {
            Section {
                HStack {
                    TextField("Add a friend", text: $newName)
                        .focused($nameFieldFocused)
                        .submitLabel(.done)
                        .onSubmit(add)
                    Button("Add", action: add)
                        .disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }

            if !bill.people.isEmpty {
                Section("Splitting with") {
                    ForEach(bill.people) { person in
                        Label {
                            Text(person.name)
                        } icon: {
                            Circle().fill(person.color).frame(width: 14, height: 14)
                        }
                    }
                    .onDelete { offsets in
                        let removed = offsets.map { bill.people[$0] }
                        removed.forEach(bill.removePerson)
                    }
                }
            }
        }
        .navigationTitle("Who's splitting?")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink("Next") { AssignView() }
                    .disabled(bill.people.isEmpty)
            }
        }
        .onAppear { nameFieldFocused = bill.people.isEmpty }
    }

    private func add() {
        bill.addPerson(named: newName)
        newName = ""
        nameFieldFocused = true
    }
}
