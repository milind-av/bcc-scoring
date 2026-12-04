import SwiftUI
import Charts

struct OverComparisonView: View {
    @EnvironmentObject private var store: AppStore
    let match: CricketMatch
    @State private var expanded = false
    var body: some View {
        if match.innings.contains(where: { !$0.overScores.isEmpty }) {
            VStack(alignment: .leading, spacing: 16) {
                HStack { Eyebrow(text: "Over-by-over comparison"); Spacer(); Button { expanded.toggle() } label: { Image(systemName: expanded ? "chevron.up" : "chevron.down").font(.caption.bold()) } }
                if let current = match.currentInnings, current.legalBalls > 0, current.legalBalls % 6 == 0, current.events.last?.delivery.extra.isLegal == true {
                    HStack {
                        Text("END OF OVER \(current.legalBalls / 6)").font(.caption.bold()).foregroundStyle(Palette.green)
                        Spacer()
                        Text("\(current.runs)/\(current.wickets)").font(.title3.bold().monospacedDigit())
                    }
                    if match.innings.count == 2, let previous = match.innings[0].overScores.first(where: { $0.over == current.legalBalls / 6 }) {
                        Text("At this stage: \(store.state.teamName(match.innings[0].battingTeamID)) \(previous.runs)/\(previous.wickets)").font(.caption).foregroundStyle(Palette.muted)
                    }
                }
                Chart {
                    ForEach(match.innings, id: \.battingTeamID) { innings in
                        LineMark(x: .value("Over", 0), y: .value("Runs", 0)).foregroundStyle(by: .value("Team", store.state.teamName(innings.battingTeamID)))
                        ForEach(innings.overScores) { point in
                            LineMark(x: .value("Over", point.over), y: .value("Runs", point.runs)).foregroundStyle(by: .value("Team", store.state.teamName(innings.battingTeamID)))
                            PointMark(x: .value("Over", point.over), y: .value("Runs", point.runs)).foregroundStyle(by: .value("Team", store.state.teamName(innings.battingTeamID))).symbolSize(16)
                        }
                    }
                }.chartForegroundStyleScale(range: [Palette.green, Color(hex: "D98C35")]).chartXAxisLabel("Overs").frame(height: 145)
                if expanded {
                    HStack { Text("Over"); Spacer(); Text(store.state.team(match.battingFirstTeamID)?.shortName ?? "1st").frame(width: 80); Text("Chase").frame(width: 80) }.font(.caption.bold()).foregroundStyle(Palette.muted)
                    ForEach(1...max(1, match.innings.map { $0.overScores.count }.max() ?? 1), id: \.self) { over in
                        HStack { Text("\(over)"); Spacer(); Text(score(at: over, innings: match.innings.first)).frame(width: 80); Text(score(at: over, innings: match.innings.count > 1 ? match.innings[1] : nil)).frame(width: 80) }.font(.caption.monospacedDigit())
                    }
                }
            }.card()
        }
    }
    private func score(at over: Int, innings: Innings?) -> String { guard let p = innings?.overScores.first(where: { $0.over == over }) else { return "—" }; return "\(p.runs)/\(p.wickets)" }
}
struct ImpactView: View {
    @EnvironmentObject private var store: AppStore
    let match: CricketMatch
    var body: some View {
        let season = RatingEngine.season(store.state)
        let analysis = season.matches[match.id]
        let impacts = analysis?.impacts ?? RatingEngine.impact(match, ratings: season.ratings)
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 12) {
                Eyebrow(text: match.status == .completed ? "Player of the match · HCC Impact v1" : "Live impact · provisional")
                if let best = impacts.first, match.innings.contains(where: { !$0.events.isEmpty }) {
                    Label(store.state.playerName(best.id), systemImage: "star.circle.fill").font(.title2.bold()).foregroundStyle(Palette.green)
                    Text(String(format: "%+.1f impact points", best.total)).font(.headline)
                }
                Text("Context-adjusted runs, wickets, pressure, fielding and recorded captain decisions. Ratings update only when the match is complete. Missing fielding entries mean unknown, not perfect fielding.").font(.caption).foregroundStyle(Palette.muted)
            }.card()
            ForEach(impacts) { impact in
                VStack(alignment: .leading, spacing: 12) {
                    HStack { Text(store.state.playerName(impact.id)).font(.headline); Spacer(); Text(String(format: "%+.1f", impact.total)).font(.title3.bold().monospacedDigit()).foregroundStyle(impact.total >= 0 ? Palette.green : .orange) }
                    HStack(spacing: 0) {
                        component("Bat", value: impact.batting); component("Bowl", value: impact.bowling); component("Field", value: impact.fielding); component("Captain", value: impact.captaincy)
                    }
                    Text(PerformanceNarrative.line(for: impact, match: match, playerName: store.state.playerName, ratings: season.ratings)).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    if impact.runsSaved > 0 || impact.drops > 0 { Text("\(impact.runsSaved) runs saved · \(impact.drops) dropped catches").font(.caption).foregroundStyle(Palette.muted) }
                    if let change = analysis?.changes.first(where: { $0.id == impact.id }) {
                        Text(String(format: "Career %.1f → %.1f (%+.1f) · Form %.1f", change.before.career, change.after.career, change.after.career - change.before.career, change.after.form)).font(.caption.bold()).foregroundStyle(Palette.green)
                        HStack(spacing: 12) { delta("BAT", before: change.before.batting, after: change.after.batting); delta("BOWL", before: change.before.bowling, after: change.after.bowling); delta("FIELD", before: change.before.fielding, after: change.after.fielding) }
                    }
                }.card()
            }
            NavigationLink("Delivery log") { ScrollView { BallHistoryView(match: match).padding() }.background(Palette.canvas).navigationTitle("Deliveries") }
            Text("Captaincy credits supplement MVP impact; they do not alter batting, bowling or fielding ratings. This is HCC’s transparent club model, not an official CricHeroes or Elo rating.").font(.caption).foregroundStyle(Palette.muted)
        }
    }
    private func component(_ title: String, value: Double) -> some View { VStack(spacing: 5) { Text(title).font(.caption).foregroundStyle(Palette.muted); Text(String(format: "%+.1f", value)).font(.subheadline.bold().monospacedDigit()) }.frame(maxWidth: .infinity) }
    private func delta(_ title: String, before: Double, after: Double) -> some View { VStack(alignment: .leading, spacing: 3) { Text(title).font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.muted); Text(String(format: "%.1f (%+.1f)", after, after - before)).font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.green) }.frame(maxWidth: .infinity, alignment: .leading) }
}
struct MatchActionsView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let matchID: String
    @State private var keeper = ""
    @State private var batter = ""
    @State private var hurt = true
    @State private var ending = false
    var body: some View {
        NavigationStack {
            Form {
                if let match = store.match(matchID), let innings = match.currentInnings {
                    Section("Wicketkeeper") {
                        Text("Current: \(innings.keeperID.map { store.state.playerName($0) } ?? "Not set")").font(.caption).foregroundStyle(.secondary)
                        Picker("New keeper", selection: $keeper) { Text("Select keeper").tag(""); ForEach(match.roster(for: innings.bowlingTeamID).filter { $0 != innings.bowlerID }, id: \.self) { Text(store.state.playerName($0)).tag($0) } }
                        Button("Change keeper") { store.updateMatch(matchID) { try ScoringEngine.changeKeeper(&$0, playerID: keeper) }; if store.errorMessage == nil { dismiss() } }.disabled(keeper.isEmpty)
                    }
                    Section("Retire a batter") {
                        Picker("Batter", selection: $batter) { Text("Select batter").tag(""); ForEach([innings.strikerID, innings.nonStrikerID].compactMap { $0 }, id: \.self) { Text(store.state.playerName($0)).tag($0) } }
                        Toggle("Retired hurt (may return)", isOn: $hurt)
                        Text(hurt ? "No wicket is charged. The batter can return when an end becomes available." : "Retired out counts as a wicket. The batter cannot return.").font(.caption).foregroundStyle(.secondary)
                        Button(hurt ? "Record retired hurt" : "Record retired out", role: hurt ? nil : .destructive) { store.updateMatch(matchID) { try ScoringEngine.retire(&$0, playerID: batter, hurt: hurt) }; if store.errorMessage == nil { dismiss() } }.disabled(batter.isEmpty)
                    }
                    Section("Close innings") {
                        Text("Use when no batter can continue, including multiple retirements. Closing a chase makes the result final.").font(.caption).foregroundStyle(.secondary)
                        Button("End innings now", role: .destructive) { ending = true }
                    }
                }
            }.navigationTitle("Match actions").navigationBarTitleDisplayMode(.inline).toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                .confirmationDialog("End this innings at the current score?", isPresented: $ending, titleVisibility: .visible) { Button("End innings", role: .destructive) { store.updateMatch(matchID) { try ScoringEngine.endInnings(&$0) }; if store.errorMessage == nil { dismiss() } } }
        }
    }
}
