import SwiftUI

struct InningsSetupView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let matchID: String
    @State private var striker = ""
    @State private var nonStriker = ""
    @State private var bowler = ""
    @State private var keeper = ""
    var body: some View {
        NavigationStack {
            Form {
                if let match = store.match(matchID) {
                    let batting = match.innings.isEmpty ? match.battingFirstTeamID : (match.battingFirstTeamID == match.teamAID ? match.teamBID : match.teamAID)
                    let bowling = batting == match.teamAID ? match.teamBID : match.teamAID
                    Section("\(store.state.teamName(batting)) · batting") {
                        playerPicker("Striker", selection: $striker, ids: match.roster(for: batting))
                        playerPicker("Non-striker", selection: $nonStriker, ids: match.roster(for: batting).filter { $0 != striker })
                    }
                    Section("\(store.state.teamName(bowling)) · bowling") {
                        playerPicker("Opening bowler", selection: $bowler, ids: match.roster(for: bowling))
                        playerPicker("Wicketkeeper", selection: $keeper, ids: match.roster(for: bowling).filter { $0 != bowler })
                    }
                }
            }.navigationTitle("Open the innings").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Start") {
                        store.updateMatch(matchID) { try ScoringEngine.beginInnings(&$0, striker: striker, nonStriker: nonStriker, bowler: bowler); if !keeper.isEmpty { try ScoringEngine.changeKeeper(&$0, playerID: keeper) } }
                        if store.errorMessage == nil { dismiss() }
                    }.bold().disabled(striker.isEmpty || nonStriker.isEmpty || bowler.isEmpty || striker == nonStriker) }
                }.onChange(of: bowler) { _, _ in if keeper == bowler { keeper = "" } }
                .onChange(of: striker) { _, _ in if striker == nonStriker { nonStriker = "" } }
        }
    }
    private func playerPicker(_ title: String, selection: Binding<String>, ids: [String]) -> some View {
        Picker(title, selection: selection) { Text("Select player").tag(""); ForEach(ids, id: \.self) { Text(store.state.playerName($0)).tag($0) } }
    }
}
struct NextPlayerView: View {
    @EnvironmentObject private var store: AppStore
    let matchID: String
    @State private var selection = ""
    @State private var tacticalChange = false
    private var needsBatter: Bool { guard let i = store.match(matchID)?.currentInnings else { return false }; return i.strikerID == nil || i.nonStrikerID == nil }
    var body: some View {
        if let match = store.match(matchID), let innings = match.currentInnings {
            VStack(alignment: .leading, spacing: 14) {
                Eyebrow(text: needsBatter ? "Next batter" : "Over complete · next bowler")
                Picker(needsBatter ? "Batter" : "Bowler", selection: $selection) {
                    Text("Select player").tag("")
                    ForEach(available(match, innings: innings), id: \.self) { Text(store.state.playerName($0)).tag($0) }
                }.pickerStyle(.menu).tint(Palette.green)
                if !needsBatter, match.captain(for: innings.bowlingTeamID) != nil {
                    Toggle("Captain’s tactical bowling change", isOn: $tacticalChange).font(.caption)
                    Text("Track pressure and outcomes throughout this first over, including negative outcomes.").font(.caption2).foregroundStyle(Palette.muted)
                }
                PrimaryButton(title: needsBatter ? "Send in batter" : "Start next over", icon: "arrow.right") {
                    store.updateMatch(matchID) { match in
                        if needsBatter { try ScoringEngine.selectBatter(&match, playerID: selection, atStrikerEnd: innings.strikerID == nil) }
                        else { try ScoringEngine.selectBowler(&match, playerID: selection, tactical: tacticalChange) }
                    }; selection = ""; tacticalChange = false
                }.disabled(selection.isEmpty)
            }.card()
        }
    }
    private func available(_ match: CricketMatch, innings: Innings) -> [String] {
        if needsBatter { return match.roster(for: innings.battingTeamID).filter { !innings.dismissedIDs.contains($0) && $0 != innings.strikerID && $0 != innings.nonStrikerID } }
        return match.roster(for: innings.bowlingTeamID).filter { $0 != innings.lastOverBowlerID && $0 != innings.keeperID }
    }
}
struct DeliveryForm: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let matchID: String
    let isWicket: Bool
    @State private var extra: Extra = .none
    @State private var batRuns = 0
    @State private var extraRuns = 1
    @State private var noBallByes = 0
    @State private var legByes = false
    @State private var wicket: Dismissal = .bowled
    @State private var out = ""
    @State private var recordFielding = false
    @State private var fielder = ""
    @State private var fieldingKind: FieldingKind = .stop
    @State private var runsSaved = 0
    @State private var runsCost = 0
    @State private var fieldPlacement = false
    @State private var bowlingChange = false
    var body: some View {
        NavigationStack {
            Form {
                if isWicket {
                    Section("Dismissal") {
                        Picker("How out", selection: $wicket) { ForEach(Dismissal.allCases, id: \.self) { Text($0.title).tag($0) } }
                        if let innings = store.match(matchID)?.currentInnings {
                            Picker("Batter out", selection: $out) {
                                if let id = innings.strikerID { Text(store.state.playerName(id)).tag(id) }
                                if wicket == .runOut, let id = innings.nonStrikerID { Text(store.state.playerName(id)).tag(id) }
                            }
                        }
                    }
                }
                Section("Delivery") {
                    Picker("Type", selection: $extra) { ForEach(Extra.allCases, id: \.self) { Text($0.title).tag($0) } }
                    if extra == .none || extra == .noBall { Stepper("Bat runs: \(batRuns)", value: $batRuns, in: 0...6) }
                    if extra != .none && extra != .noBall { Stepper("\(extra == .wide ? "Total wides (includes penalty)" : "Extra runs"): \(extraRuns)", value: $extraRuns, in: 1...10) }
                    if extra == .noBall {
                        Text("1 no-ball penalty is added automatically.").font(.caption).foregroundStyle(.secondary)
                        Stepper("Additional byes: \(noBallByes)", value: $noBallByes, in: 0...6).disabled(batRuns > 0)
                        if noBallByes > 0 { Toggle("Leg byes", isOn: $legByes) }
                    }
                }
                Section("Fielding · optional on every ball") {
                    Toggle("Record fielding action", isOn: $recordFielding)
                    if recordFielding, let match = store.match(matchID), let innings = match.currentInnings {
                        Picker("Action", selection: $fieldingKind) { ForEach(FieldingKind.allCases, id: \.self) { Text($0.title).tag($0) } }.accessibilityIdentifier("fieldingActionPicker")
                        Picker("Fielder", selection: $fielder) { Text("Select fielder").tag(""); ForEach(match.roster(for: innings.bowlingTeamID), id: \.self) { Text(store.state.playerName($0)).tag($0) } }
                        if fieldingKind == .droppedCatch || fieldingKind == .misfield { Stepper("Runs cost: \(runsCost)", value: $runsCost, in: 0...6) }
                        else { Stepper("Runs saved: \(runsSaved)", value: $runsSaved, in: 0...6) }
                        Text("Runs saved or cost are impact stats. They do not change the actual score entered above.").font(.caption).foregroundStyle(.secondary)
                    }
                }
                if let match = store.match(matchID), let innings = match.currentInnings, let captain = match.captain(for: innings.bowlingTeamID) {
                    Section("Captaincy · \(store.state.playerName(captain))") {
                        if recordFielding { Toggle("This field placement affected the play", isOn: $fieldPlacement) }
                        Toggle("Credit this bowling change", isOn: $bowlingChange)
                        Text("Record evidence, including unsuccessful decisions. Bowling-change credit applies only to the first over in a spell. Outcomes determine positive or negative impact.").font(.caption).foregroundStyle(.secondary)
                    }
                }
                Section {
                    Text("Total added: \(delivery.total)\(isWicket ? " + wicket" : "")").font(.headline)
                    if isWicket { Text("For a run out, record completed runs only. Strike rotates automatically; use Swap on the scoring screen if the batters’ actual ends differ.").font(.caption).foregroundStyle(.secondary) }
                }
            }.navigationTitle(isWicket ? "Record wicket" : "Extras & other runs").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Record") {
                        store.updateMatch(matchID) { try ScoringEngine.score(&$0, delivery: delivery) }
                        if store.errorMessage == nil { dismiss() }
                    }.bold() }
                }
                .onAppear { if isWicket { extra = .none; out = store.match(matchID)?.currentInnings?.strikerID ?? "" } }
                .onChange(of: extra) { _, _ in batRuns = 0; extraRuns = 1; noBallByes = 0 }
                .onChange(of: batRuns) { _, value in if value > 0 { noBallByes = 0 } }
                .onChange(of: wicket) { _, value in if value == .caught { recordFielding = true; fieldingKind = .catchTaken }
                    else if value == .stumped { recordFielding = true; fieldingKind = .stumping; fielder = store.match(matchID)?.currentInnings?.keeperID ?? "" }
                    else if value == .runOut { recordFielding = true; fieldingKind = .runOut }
                    else { recordFielding = false }
                    if value != .runOut { out = store.match(matchID)?.currentInnings?.strikerID ?? "" } }
        }
    }
    private var delivery: Delivery {
        Delivery(batRuns: (extra == .none || extra == .noBall) ? batRuns : 0, extra: extra, extraRuns: extra == .none ? 0 : extra == .noBall ? 1 : extraRuns,
            wicket: isWicket ? wicket : nil, dismissedPlayerID: isWicket ? out : nil, noBallByes: extra == .noBall ? noBallByes : 0, noBallLegByes: legByes,
            fielding: recordFielding ? FieldingCredit(playerID: fielder, kind: fieldingKind, runsSaved: [.droppedCatch, .misfield].contains(fieldingKind) ? 0 : runsSaved, runsCost: [.droppedCatch, .misfield].contains(fieldingKind) ? runsCost : 0) : nil,
            captainCredit: (fieldPlacement && recordFielding) || bowlingChange ? CaptainCredit(fieldPlacement: fieldPlacement && recordFielding, bowlingChange: bowlingChange) : nil)
    }
}
