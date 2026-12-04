import SwiftUI

struct MatchesView: View {
    @EnvironmentObject private var store: AppStore
    @State private var path: [String] = []
    @State private var filter = "All"
    @State private var createMatch = false
    private var filtered: [CricketMatch] {
        store.state.matches.filter { filter == "All" || (filter == "Live" && ($0.status == .live || $0.status == .inningsBreak)) || (filter == "Results" && $0.status == .completed) || (filter == "Upcoming" && $0.status == .scheduled) }
    }
    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 8) {
                            Eyebrow(text: "BCC • CLUB CRICKET")
                            Text("Every ball.\nEvery moment.").font(.system(size: 34, weight: .bold, design: .rounded)).tracking(-1).foregroundStyle(Palette.ink)
                        }
                        Spacer()
                        Image("BCCMark").resizable().scaledToFit().padding(3)
                            .frame(width: 54, height: 54).background(Palette.deep).clipShape(RoundedRectangle(cornerRadius: 18))
                    }
                    HStack(spacing: 6) {
                        Circle().fill(store.hasConflict ? .orange : Palette.green).frame(width: 6, height: 6)
                        Text(store.syncLabel).font(.caption).foregroundStyle(Palette.muted)
                        Spacer()
                        Text(store.role.title).font(.caption.bold()).foregroundStyle(Palette.green)
                    }
                    if store.hasConflict || store.syncIssue != nil {
                        Label(store.syncIssue ?? "Open Club settings to resolve the sync conflict.", systemImage: "exclamationmark.arrow.triangle.2.circlepath")
                            .font(.caption).foregroundStyle(.orange).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(.orange.opacity(0.08)).clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    if store.canManage {
                        PrimaryButton(title: "New match", icon: "plus.circle.fill") { createMatch = true }
                            .disabled(store.state.teams.filter { $0.playerIDs.count >= 2 }.count < 2)
                        if store.state.teams.filter({ $0.playerIDs.count >= 2 }).count < 2 {
                            Text("Add players and create two teams with at least two players each to start.").font(.caption).foregroundStyle(Palette.muted)
                        }
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(["All", "Live", "Upcoming", "Results"], id: \.self) { item in
                                Button { filter = item } label: {
                                    Text(item).font(.subheadline.weight(.semibold)).padding(.horizontal, 18).padding(.vertical, 10)
                                        .background(filter == item ? Palette.deep : Palette.surface).foregroundStyle(filter == item ? Palette.onHero : Palette.muted).clipShape(Capsule())
                                }.buttonStyle(.plain)
                            }
                        }
                    }
                    if filtered.isEmpty {
                        EmptyCard(icon: "sportscourt", title: store.state.matches.isEmpty ? "Your next innings starts here" : "No \(filter.lowercased()) matches", message: store.state.matches.isEmpty ? "Build your squad, set up a match, and keep the whole club in the game." : "Matches will appear here when they’re ready.")
                        if store.state.players.isEmpty && store.state.teams.isEmpty && !store.isConnected {
                            Button { store.loadDemo() } label: { Label("Explore a sample match", systemImage: "play.circle").frame(maxWidth: .infinity) }.padding(.vertical, 8)
                        }
                    }
                    ForEach(filtered) { match in
                        NavigationLink { MatchDetailView(matchID: match.id) } label: { MatchCard(match: match) }.buttonStyle(.plain)
                    }
                    HStack(spacing: 8) {
                        Image(systemName: "heart.fill").foregroundStyle(Palette.green)
                        Text("Made for the love of club cricket.").foregroundStyle(Palette.muted)
                    }.font(.caption).frame(maxWidth: .infinity).padding(.vertical, 12)
                }.padding(20)
            }.background(Palette.canvas).navigationBarHidden(true)
                .refreshable { await store.syncNow() }
                .navigationDestination(for: String.self) { MatchDetailView(matchID: $0) }
                .onAppear {
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("--preview-match"), path.isEmpty, let match = store.state.matches.first { path = [match.id] }
                    #endif
                }
                .sheet(isPresented: $createMatch) { NewMatchView() }
        }
    }
}
struct MatchCard: View {
    @EnvironmentObject private var store: AppStore
    let match: CricketMatch
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack { Text(match.title).font(.caption.weight(.semibold)).foregroundStyle(Palette.muted).lineLimit(1); Spacer(); StatusPill(status: match.status) }
            teamRow(match.teamAID)
            teamRow(match.teamBID)
            Divider()
            if match.status == .completed {
                Text(match.result(teamName: store.state.teamName)).font(.subheadline.bold()).foregroundStyle(Palette.green)
            } else if let needed = match.runsRequired {
                Text("Need \(needed) from \(match.ballsRemaining) balls").font(.subheadline.bold()).foregroundStyle(Palette.green)
            } else {
                Label(match.venue.isEmpty ? "Venue to be confirmed" : match.venue, systemImage: "mappin.and.ellipse").font(.caption).foregroundStyle(Palette.muted)
            }
            HStack { Text("\(match.oversLimit) overs").font(.caption).foregroundStyle(Palette.muted); Spacer(); Text(match.status == .live && store.canScore ? "Continue scoring" : "View scorecard").font(.caption.bold()); Image(systemName: "arrow.up.right").font(.caption.bold()) }.foregroundStyle(Palette.green)
        }.card()
    }
    private func teamRow(_ id: String) -> some View {
        let innings = match.innings.first { $0.battingTeamID == id }
        return HStack(spacing: 12) {
            TeamBadge(team: store.state.team(id))
            VStack(alignment: .leading, spacing: 3) {
                Text(store.state.teamName(id)).font(.subheadline.bold()).foregroundStyle(Palette.ink)
                if match.currentInnings?.battingTeamID == id && match.status == .live { Text("BATTING").font(.system(size: 9, weight: .heavy)).tracking(1).foregroundStyle(Palette.green) }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 3) {
                Text(innings.map { "\($0.runs)/\($0.wickets)" } ?? "—").font(.system(size: 24, weight: .bold, design: .rounded)).foregroundStyle(Palette.ink)
                Text(innings.map { "(\($0.overs) ov)" } ?? "Yet to bat").font(.caption).foregroundStyle(Palette.muted)
            }
        }
    }
}
struct NewMatchView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var title = "Club friendly"
    @State private var venue = ""
    @State private var pitch = ""
    @State private var address = ""
    @State private var maps = ""
    @State private var overs = 20
    @State private var teamA = ""
    @State private var teamB = ""
    @State private var tossWinner = ""
    @State private var decision = "Bat"
    @State private var captainA = ""
    @State private var captainB = ""
    @State private var validation: String?
    private var eligible: [Team] { store.state.teams.filter { $0.playerIDs.count >= 2 } }
    var body: some View {
        NavigationStack {
            Form {
                Section("Match details") { TextField("Match name", text: $title); Stepper("\(overs) overs per innings", value: $overs, in: 1...50) }
                Section("Ground · entered manually") {
                    TextField("Stadium / ground name", text: $venue)
                    TextField("Pitch number, e.g. 3 or North", text: $pitch)
                    TextField("Street address / city", text: $address)
                    TextField("Google Maps link (optional)", text: $maps).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Text("No location permission is used. Enter an address or paste a Maps link so players can open directions.").font(.caption).foregroundStyle(.secondary)
                }
                Section("Teams & playing squads") {
                    Picker("Home", selection: $teamA) { Text("Select team").tag(""); ForEach(eligible) { Text($0.name).tag($0.id) } }
                    Picker("Away", selection: $teamB) { Text("Select team").tag(""); ForEach(eligible.filter { $0.id != teamA }) { Text($0.name).tag($0.id) } }
                    Text("The current team rosters become this match’s playing squads. Edit rosters in Teams before creating the match. Players cannot be on both sides.").font(.caption).foregroundStyle(.secondary)
                }
                Section("Captains · for decision impact") {
                    if let a = store.state.team(teamA) { captainPicker(a.name, selection: $captainA, ids: a.playerIDs) }
                    if let b = store.state.team(teamB) { captainPicker(b.name, selection: $captainB, ids: b.playerIDs) }
                }
                Section("Toss") {
                    Picker("Won by", selection: $tossWinner) { Text("Select team").tag(""); ForEach(eligible.filter { $0.id == teamA || $0.id == teamB }) { Text($0.name).tag($0.id) } }
                    Picker("Elected to", selection: $decision) { Text("Bat").tag("Bat"); Text("Bowl").tag("Bowl") }.pickerStyle(.segmented)
                }
                if let validation { Section { Text(validation).foregroundStyle(.red) } }
            }.navigationTitle("New match").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }; ToolbarItem(placement: .confirmationAction) { Button("Create") { create() }.bold() } }
                .onChange(of: teamA) { _, _ in tossWinner = ""; if teamB == teamA { teamB = "" } }
                .onChange(of: teamB) { _, _ in tossWinner = "" }
        }
    }
    private func captainPicker(_ title: String, selection: Binding<String>, ids: [String]) -> some View {
        Picker(title, selection: selection) { Text("Select captain").tag(""); ForEach(ids, id: \.self) { Text(store.state.playerName($0)).tag($0) } }
    }
    private func create() {
        guard !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let a = store.state.team(teamA), let b = store.state.team(teamB), teamA != teamB,
              [teamA, teamB].contains(tossWinner) else { validation = "Enter a match name, select two teams and record the toss."; return }
        guard Set(a.playerIDs).isDisjoint(with: b.playerIDs) else { validation = "A player is in both teams. Update the team rosters first."; return }
        let battingFirst = decision == "Bat" ? tossWinner : (tossWinner == teamA ? teamB : teamA)
        var match = CricketMatch(title: title, venue: venue, oversLimit: overs, teamA: a, teamB: b, battingFirstTeamID: battingFirst, tossNote: "\(store.state.teamName(tossWinner)) won the toss and chose to \(decision.lowercased())")
        match.pitchNumber = pitch; match.groundAddress = address; match.mapsURL = maps.trimmingCharacters(in: .whitespacesAndNewlines)
        if !match.mapsURL.isEmpty { guard let url = URL(string: match.mapsURL), url.scheme == "https", ["google.com", "www.google.com", "maps.google.com", "maps.app.goo.gl", "goo.gl"].contains(url.host ?? "") else { validation = "Paste an HTTPS Google Maps link, or enter the address above."; return } }
        match.teamACaptainID = a.playerIDs.contains(captainA) ? captainA : nil; match.teamBCaptainID = b.playerIDs.contains(captainB) ? captainB : nil
        store.addMatch(match)
        if store.errorMessage == nil { dismiss() }
    }
}
