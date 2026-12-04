import SwiftUI

struct PeopleView: View {
    @Environment(Bill.self) private var bill
    @State private var newName = ""
    @FocusState private var nameFieldFocused: Bool
    // same key the chat box uses
    @AppStorage("userName") private var userName = ""
    @State private var yourName = ""

    private var you: String { userName.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        List {
            if you.isEmpty {
                Section {
                    HStack {
                        TextField("Your name", text: $yourName)
                            .submitLabel(.done)
                            .onSubmit(addYourself)
                        Button("Add me", action: addYourself)
                            .disabled(yourName.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                } footer: {
                    Text("Saved on this iPhone so you're added to every bill.")
                }
            } else if !isOnBill(you) {
                Section {
                    Button("Add yourself (\(you))", systemImage: "person.badge.plus") {
                        bill.addPerson(named: you)
                    }
                }
            }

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
                            Text(isYou(person.name) ? "\(person.name) (you)" : person.name)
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
        .onAppear {
            // only on a fresh bill, so removing yourself sticks
            if bill.people.isEmpty && !you.isEmpty {
                bill.addPerson(named: you)
            }
            nameFieldFocused = !you.isEmpty && bill.people.count <= 1
        }
    }

    private func isYou(_ name: String) -> Bool {
        !you.isEmpty && name.caseInsensitiveCompare(you) == .orderedSame
    }

    private func isOnBill(_ name: String) -> Bool {
        bill.people.contains { $0.name.caseInsensitiveCompare(name) == .orderedSame }
    }

    private func addYourself() {
        let name = String(yourName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Bill.maxNameLength))
        guard !name.isEmpty else { return }
        userName = name
        if !isOnBill(name) {
            bill.addPerson(named: name)
        }
        yourName = ""
        nameFieldFocused = true
    }

    private func add() {
        bill.addPerson(named: newName)
        newName = ""
        nameFieldFocused = true
    }
}
