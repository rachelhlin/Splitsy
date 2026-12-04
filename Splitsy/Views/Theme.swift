import SwiftUI
import UIKit

extension Person {
    static let palette: [Color] = [.blue, .orange, .green, .pink, .purple, .teal, .red, .indigo]
    var color: Color { Self.palette[colorIndex % Self.palette.count] }
}

extension FormatStyle where Self == Decimal.FormatStyle.Currency {
    static var usd: Self { .currency(code: "USD") }
}

struct MoneyField: View {
    @Binding var value: Decimal
    // otherwise VoiceOver just reads the placeholder
    var label: String = "Amount"

    var body: some View {
        TextField("0.00", value: $value, format: .number.precision(.fractionLength(2)))
            .keyboardType(.decimalPad)
            .multilineTextAlignment(.trailing)
            .monospacedDigit()
            .accessibilityLabel(label)
    }
}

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
        // VoiceOver can't see the fill color
        .accessibilityLabel(name)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

extension View {
    // decimal pad has no return key
    func keyboardDoneButton() -> some View {
        toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                }
            }
        }
    }
}
