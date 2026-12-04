import SwiftUI
#if os(iOS)
import UIKit
#endif

enum Palette {
    static func adaptive(_ light: String, _ dark: String) -> Color {
        #if os(iOS)
        return Color(uiColor: UIColor { traits in UIColor(Color(hex: traits.userInterfaceStyle == .dark ? dark : light)) })
        #else
        return Color(hex: light)
        #endif
    }
    static let green = adaptive("167D62", "79D6AD")
    static let deep = adaptive("103C32", "103C32")
    static let canvas = adaptive("F4F5EF", "0C1713")
    static let surface = adaptive("FFFFFF", "16281F")
    static let ink = adaptive("182D28", "E8F2EA")
    static let muted = adaptive("6B7B74", "A3B5A8")
    static let lime = adaptive("D5F478", "D5F478")
    static let onHero = adaptive("FFFFFF", "FFFFFF")
    static let heroAccent = adaptive("79D6AD", "79D6AD")
    static let buttonInk = adaptive("FFFFFF", "103C32")
    static let danger = adaptive("B54735", "FFAD98")
    static let dangerSurface = adaptive("F9E9E5", "48291F")
}

extension Color {
    init(hex: String) {
        let value = UInt64(hex, radix: 16) ?? 0x167D62
        self.init(.sRGB, red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255, opacity: 1)
    }
}
struct TeamBadge: View {
    let team: Team?
    var size: CGFloat = 42
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Text(team?.shortName ?? "XI").font(.system(size: size * 0.25, weight: .black, design: .rounded))
            .frame(width: size, height: size).background(Color(hex: team?.color ?? "167D62").opacity(0.12))
            .foregroundStyle(scheme == .dark ? Palette.lime : Color(hex: team?.color ?? "167D62")).clipShape(RoundedRectangle(cornerRadius: size * 0.32))
    }
}
struct Eyebrow: View {
    let text: String
    var body: some View { Text(text.uppercased()).font(.system(size: 11, weight: .bold, design: .rounded)).tracking(1.5).foregroundStyle(Palette.muted) }
}
struct StatusPill: View {
    let status: MatchStatus
    var darkSurface = false
    private var accent: Color { darkSurface ? Palette.heroAccent : Palette.green }
    var body: some View {
        HStack(spacing: 5) {
            if status == .live { Circle().fill(accent).frame(width: 6, height: 6) }
            Text(status == .live ? "LIVE" : status == .completed ? "RESULT" : status == .inningsBreak ? "BREAK" : "UPCOMING")
                .font(.system(size: 10, weight: .heavy, design: .rounded)).tracking(0.6)
        }.padding(.horizontal, 9).padding(.vertical, 6)
            .foregroundStyle(status == .live ? accent : Palette.muted)
            .background(status == .live ? accent.opacity(0.10) : Palette.canvas).clipShape(Capsule())
    }
}
struct PrimaryButton: View {
    let title: String
    var icon: String = "plus"
    let action: () -> Void
    var body: some View {
        Button(action: action) { Label(title, systemImage: icon).font(.headline).foregroundStyle(Palette.buttonInk).frame(maxWidth: .infinity).padding(.vertical, 10) }
            .buttonStyle(.borderedProminent).tint(Palette.green).buttonBorderShape(.roundedRectangle(radius: 16))
    }
}
struct EmptyCard: View {
    let icon: String; let title: String; let message: String
    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: icon).font(.system(size: 36, weight: .light)).foregroundStyle(Palette.green).padding(20).background(Palette.green.opacity(0.08)).clipShape(Circle())
            Text(title).font(.title2.bold()).foregroundStyle(Palette.ink)
            Text(message).font(.subheadline).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
        }.frame(maxWidth: .infinity).padding(28).background(Palette.surface).clipShape(RoundedRectangle(cornerRadius: 24))
    }
}
extension View {
    func card() -> some View { padding(18).background(Palette.surface).clipShape(RoundedRectangle(cornerRadius: 22)) }
}
struct BallChip: View {
    let delivery: Delivery
    var body: some View {
        Text(delivery.label).font(.system(size: 13, weight: .bold, design: .rounded))
            .frame(minWidth: 35, minHeight: 35)
            .foregroundStyle(delivery.wicket != nil ? Palette.onHero : delivery.batRuns >= 4 ? Palette.deep : Palette.ink)
            .background(delivery.wicket != nil ? Color(hex: "A94432") : delivery.batRuns >= 4 ? Palette.lime : Palette.canvas)
            .clipShape(Circle()).accessibilityLabel(delivery.wicket != nil ? "Wicket, \(delivery.total) runs" : "\(delivery.total) runs, \(delivery.extra.title)")
    }
}
