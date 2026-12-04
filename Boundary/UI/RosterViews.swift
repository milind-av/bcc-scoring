import SwiftUI

struct PlayersView: View {
    @EnvironmentObject private var store: AppStore
    @State private var search = ""
    @State private var showAdd = false
    @State private var editing: Player?
    private var players: [Player] { store.state.players.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending } }
    var body: some View {
        let ratings = RatingEngine.season(store.state).ratings
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack { Eyebrow(text: "\(store.state.players.count) in the club"); Spacer(); if store.canManage { Button { showAdd = true } label: { Label("Add player", systemImage: "plus").font(.subheadline.bold()) } } }
                    if players.isEmpty { EmptyCard(icon: "person.crop.circle.badge.plus", title: search.isEmpty ? "Build your squad" : "No players found", message: "A name is all you need. Add a phone number if you’d like to keep it on file.") }
                    ForEach(players) { player in
                        NavigationLink { PlayerProfileView(playerID: player.id) } label: {
                            HStack(spacing: 14) {
                                Text(player.initials).font(.subheadline.bold()).foregroundStyle(Palette.green).frame(width: 48, height: 48).background(Palette.green.opacity(0.09)).clipShape(Circle())
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(player.name).font(.headline).foregroundStyle(Palette.ink)
                                    Text(player.specialty).font(.caption).foregroundStyle(Palette.muted)
                                    if store.canManage && !player.phone.isEmpty { Text(player.phone).font(.caption).foregroundStyle(Palette.muted) }
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 5) { Text(String(format: "%.1f", ratings[player.id]?.career ?? 50)).font(.headline).foregroundStyle(Palette.green); Text("CAREER").font(.system(size: 8, weight: .bold)).tracking(0.8).foregroundStyle(Palette.muted) }
                                Image(systemName: store.canManage ? "pencil" : "person.fill").font(.caption).foregroundStyle(Palette.muted)
                            }.card()
                        }.buttonStyle(.plain)
                    }
                    Label("Phone numbers stay private to club admins.", systemImage: "lock.shield").font(.caption).foregroundStyle(Palette.muted).padding(.top, 5)
                }.padding(20)
            }.background(Palette.canvas).navigationTitle("Players").searchable(text: $search, prompt: "Find a player")
                .sheet(isPresented: $showAdd) { PlayerForm(player: nil) }
                .sheet(item: $editing) { PlayerForm(player: $0) }
        }
    }
}
struct PlayerForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let player: Player?
    @State private var name = ""
    @State private var phone = ""
    @State private var specialty = "All-rounder"
    var body: some View {
        NavigationStack {
            Form {
                Section("Player details") {
                    TextField("Full name", text: $name).textContentType(.name).textInputAutocapitalization(.words)
                    TextField("Mobile number (optional)", text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
                    Picker("Role", selection: $specialty) { ForEach(["Batter", "Bowler", "All-rounder", "Wicketkeeper"], id: \.self) { Text($0).tag($0) } }
                }
                Section { Text("No account, invitation, or login needed. Phone numbers are never included in public scorecards and are visible only to owner/admin access.").font(.footnote).foregroundStyle(.secondary) }
            }.navigationTitle(player == nil ? "Add player" : "Edit player").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Save") {
                        store.addPlayer(name: name, phone: phone.trimmingCharacters(in: .whitespacesAndNewlines), specialty: specialty, id: player?.id)
                        if store.errorMessage == nil { dismiss() }
                    }.bold().disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
                }
                .onAppear { if let player { name = player.name; phone = player.phone; specialty = player.specialty } }
        }
    }
}
struct TeamsView: View {
    @EnvironmentObject private var store: AppStore
    @State private var adding = false
    @State private var editing: Team?
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if store.canManage { PrimaryButton(title: "Create team", icon: "plus") { adding = true } }
                    if store.state.teams.isEmpty { EmptyCard(icon: "shield.lefthalf.filled", title: "Find your colours", message: "Create your teams and pick their players. The same club roster can be used across different matches.") }
                    ForEach(store.state.teams) { team in
                        Button { editing = team } label: {
                            VStack(alignment: .leading, spacing: 18) {
                                HStack(spacing: 14) {
                                    TeamBadge(team: team, size: 54)
                                    VStack(alignment: .leading, spacing: 4) { Text(team.name).font(.headline).foregroundStyle(Palette.ink); Text("\(team.playerIDs.count) players").font(.subheadline).foregroundStyle(Palette.muted) }
                                    Spacer(); if store.canManage { Image(systemName: "arrow.up.right").foregroundStyle(Palette.green) }
                                }
                                Text(team.playerIDs.prefix(4).map { store.state.playerName($0) }.joined(separator: " · ") + (team.playerIDs.count > 4 ? " +\(team.playerIDs.count - 4)" : ""))
                                    .font(.caption).foregroundStyle(Palette.muted).lineLimit(2)
                            }.frame(maxWidth: .infinity, alignment: .leading).card()
                        }.buttonStyle(.plain).disabled(!store.canManage)
                    }
                }.padding(20)
            }.background(Palette.canvas).navigationTitle("Teams")
                .sheet(isPresented: $adding) { TeamForm(team: nil) }
                .sheet(item: $editing) { TeamForm(team: $0) }
        }
    }
}
struct TeamForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let team: Team?
    @State private var name = ""
    @State private var shortName = ""
    @State private var color = "167D62"
    @State private var selected = Set<String>()
    @State private var search = ""
    private let colors = ["167D62", "D98C35", "4568BA", "B35471", "7359A6", "317C94"]
    var body: some View {
        NavigationStack {
            Form {
                Section("Team") {
                    TextField("Team name", text: $name)
                    TextField("Short name (2–5 letters)", text: $shortName).textInputAutocapitalization(.characters).onChange(of: shortName) { _, value in shortName = String(value.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(5)) }
                    HStack { Text("Team colour"); Spacer(); ForEach(colors, id: \.self) { value in Button { color = value } label: { Circle().fill(Color(hex: value)).frame(width: 27, height: 27).overlay { if color == value { Image(systemName: "checkmark").font(.caption.bold()).foregroundStyle(.white) } } }.buttonStyle(.plain).accessibilityLabel("Team colour \(value)") } }
                }
                Section("Squad · \(selected.count) selected") {
                    if store.state.players.isEmpty { Text("Add players from the Players tab first.").foregroundStyle(.secondary) }
                    ForEach(store.state.players.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }) { player in
                        Button { if selected.contains(player.id) { selected.remove(player.id) } else { selected.insert(player.id) } } label: {
                            HStack { Text(player.name).foregroundStyle(Palette.ink); Spacer(); Image(systemName: selected.contains(player.id) ? "checkmark.circle.fill" : "circle").foregroundStyle(selected.contains(player.id) ? Palette.green : .gray) }
                        }
                    }
                }
                Section { Text("Roster changes apply to future matches. Existing matches keep their original playing squads.").font(.caption).foregroundStyle(.secondary) }
            }.searchable(text: $search, prompt: "Find squad players").navigationTitle(team == nil ? "Create team" : "Edit team").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Save") {
                        store.saveTeam(Team(id: team?.id ?? UUID().uuidString, name: name.trimmingCharacters(in: .whitespacesAndNewlines), shortName: shortName, color: color, playerIDs: store.state.players.filter { selected.contains($0.id) }.map(\.id)))
                        if store.errorMessage == nil { dismiss() }
                    }.bold().disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || shortName.count < 2) }
                }.onAppear { if let team { name = team.name; shortName = team.shortName; color = team.color; selected = Set(team.playerIDs) } }
        }
    }
}
