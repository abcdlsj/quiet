import SwiftUI

/// Bottom thumb-zone floating controls (`docs/DESIGN.md` §7.4):
/// - Bottom-leading/center: Frosted capsule (`Thread` / `Pages` switcher + Search button)
/// - Bottom-trailing: Independent 52pt circular `+` Quick Capture button
/// Gently recedes while scrolling downward through long reading sessions.
struct FloatingDockView: View {
    @Environment(QuietStore.self) private var store
    @Namespace private var tabNamespace

    var body: some View {
        HStack(spacing: 12) {
            // Translucent frosted glass navigation pill
            HStack(spacing: 4) {
                tabButton(tab: .thread, label: store.settings.effectiveFeedName, symbol: "clock")
                tabButton(tab: .pages, label: "Pages", symbol: "doc.on.doc")

                Rectangle()
                    .fill(QuietPalette.hairline)
                    .frame(width: 0.75, height: 20)
                    .padding(.horizontal, 4)

                Button {
                    QuietHaptics.lightImpact()
                    store.isSearchPresented = true
                } label: {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .frame(width: 40, height: 38)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Quick Search")
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 6)
            .background(
                Capsule(style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(
                        Capsule(style: .continuous)
                            .stroke(QuietPalette.hairline.opacity(0.9), lineWidth: 0.6)
                    )
                    .shadow(color: .black.opacity(0.10), radius: 16, y: 6)
            )

            Spacer(minLength: 4)

            // Independent 52pt circular Quick Capture FAB in right-thumb zone
            Button {
                QuietHaptics.mediumImpact()
                store.isQuickCapturePresented = true
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 21, weight: .semibold))
                    .foregroundStyle(QuietPalette.fabInk)
                    .frame(width: 52, height: 52)
                    .background(
                        Circle()
                            .fill(QuietPalette.fabBg)
                            .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
                    )
            }
            .buttonStyle(QuietScaleButtonStyle())
            .accessibilityLabel("Quick Capture")
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 10)
        .scaleEffect(store.dockCondensed ? 0.90 : 1.0, anchor: .bottom)
        .opacity(store.dockCondensed ? 0.45 : 1.0)
        .offset(y: store.dockCondensed ? 14 : 0)
        .animation(.spring(response: 0.30, dampingFraction: 0.82), value: store.dockCondensed)
    }

    private func tabButton(tab: QuietPrimaryTab, label: String, symbol: String) -> some View {
        let selected = store.activeTab == tab
        return Button {
            if store.activeTab != tab {
                QuietHaptics.selectionChanged()
                withAnimation(.spring(response: 0.26, dampingFraction: 0.84)) {
                    store.activeTab = tab
                    store.dockCondensed = false
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: symbol)
                    .font(.system(size: 13.5, weight: selected ? .semibold : .regular))
                Text(label)
                    .font(.system(size: 13.5, weight: selected ? .semibold : .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(selected ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
            .padding(.horizontal, 13)
            .padding(.vertical, 9)
            .background {
                if selected {
                    Capsule(style: .continuous)
                        .fill(QuietPalette.bgActive.opacity(0.9))
                        .matchedGeometryEffect(id: "quiet.activeTab", in: tabNamespace)
                }
            }
        }
        .buttonStyle(.plain)
    }
}

private struct QuietScaleButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.92 : 1.0)
            .animation(.spring(response: 0.22, dampingFraction: 0.72), value: configuration.isPressed)
    }
}

struct QuietToastBanner: View {
    let message: String

    var body: some View {
        Text(message)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(QuietPalette.fabInk)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(
                Capsule(style: .continuous)
                    .fill(QuietPalette.fabBg)
                    .shadow(color: .black.opacity(0.16), radius: 12, y: 4)
            )
            .allowsHitTesting(false)
    }
}
