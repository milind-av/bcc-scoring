import SwiftUI

@main
struct HCCScoringApp: App {
    @StateObject private var store = AppStore()
    var body: some Scene {
        WindowGroup {
            RootView().environmentObject(store).tint(Palette.green)
        }
    }
}
struct RootView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.scenePhase) private var scenePhase
    var body: some View {
        TabView {
            MatchesView().tabItem { Label("Matches", systemImage: "sportscourt") }
            PlayersView().tabItem { Label("Players", systemImage: "person.2") }
            TeamsView().tabItem { Label("Teams", systemImage: "shield.lefthalf.filled") }
            SettingsView().tabItem { Label("Club", systemImage: "slider.horizontal.3") }
        }
        .alert("Something needs attention", isPresented: Binding(get: { store.errorMessage != nil }, set: { if !$0 { store.errorMessage = nil } })) {
            Button("OK", role: .cancel) { store.errorMessage = nil }
        } message: { Text(store.errorMessage ?? "") }
        .task {
            while !Task.isCancelled {
                if scenePhase == .active { await store.syncNow() }
                try? await Task.sleep(for: .seconds(15))
            }
        }
        .onOpenURL { GoogleAuth.handleURL($0) }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await store.syncNow() } } }
    }
}
