import SwiftUI

extension Person {
    static let palette: [Color] = [.blue, .orange, .green, .pink, .purple, .teal, .red, .indigo]
    var color: Color { Self.palette[colorIndex % Self.palette.count] }
}

extension FormatStyle where Self == Decimal.FormatStyle.Currency {
    static var usd: Self { .currency(code: "USD") }
}

/// Editable dollar amount, right-aligned, with a number pad.
struct MoneyField: View {
    @Binding var value: Decimal

    var body: some View {
        TextField("0.00", value: $value, format: .number.precision(.fractionLength(2)))
            .keyboardType(.decimalPad)
            .multilineTextAlignment(.trailing)
            .monospacedDigit()
    }
}

/// A tappable name chip, filled in when that person is on the item.
struct PersonChip: View {
    let name: String
    let color: Color
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(name)
                .font(.subheadline.weight(.medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(selected ? color : color.opacity(0.12), in: Capsule())
                .foregroundStyle(selected ? Color.white : color)
        }
        .buttonStyle(.plain)
    }
}
