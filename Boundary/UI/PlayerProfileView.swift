import SwiftUI
import Charts

struct PlayerProfileView: View {
    @EnvironmentObject private var store: AppStore
    let playerID: String
    @State private var editing = false
    @State private var removeDetails = false
    var body: some View {
        let season = RatingEngine.season(store.state)
        let ratings = season.ratings[playerID] ?? SkillRatings()
        if let player = store.state.players.first(where: { $0.id == playerID }) {
            ScrollView {
                VStack(spacing: 20) {
                    VStack(spacing: 12) {
                        Text(player.initials).font(.largeTitle.bold()).foregroundStyle(Palette.green).frame(width: 85, height: 85).background(Palette.green.opacity(0.10)).clipShape(Circle())
                        Text(player.name).font(.title2.bold()); Text(player.specialty).foregroundStyle(Palette.muted)
                        if store.canManage && !player.phone.isEmpty { Text(player.phone).font(.subheadline).textSelection(.enabled) }
                    }.frame(maxWidth: .infinity).card()
                    VStack(alignment: .leading, spacing: 14) {
                        Eyebrow(text: "Career rating · out of 100")
                        HStack(alignment: .firstTextBaseline) {
                            Text(String(format: "%.1f", ratings.career)).font(.system(size: 52, weight: .bold, design: .rounded)).foregroundStyle(Palette.green)
                            Spacer()
                            VStack(alignment: .trailing, spacing: 5) { Text(String(format: "Form %.1f", ratings.form)).font(.headline); Text("\(ratings.mvpAwards) MVP awards").font(.caption).foregroundStyle(Palette.muted) }
                        }
                        let history = careerHistory(season)
                        if !history.isEmpty {
                            Chart(Array(history.enumerated()), id: \.offset) { index, item in
                                LineMark(x: .value("Match", index + 1), y: .value("Career", item.after.career)).foregroundStyle(Palette.green)
                                PointMark(x: .value("Match", index + 1), y: .value("Career", item.after.career)).foregroundStyle(Palette.green)
                            }.chartYScale(domain: 0...100).chartXAxisLabel("Completed matches").frame(height: 120)
                        }
                        Text("Career rating balances your full match history. Recent form reacts faster to your latest run of performances, including recorded captaincy impact.").font(.caption).foregroundStyle(Palette.muted)
                    }.card()
                    VStack(alignment: .leading, spacing: 18) {
                        Eyebrow(text: "HCC ratings · out of 100")
                        rating("Batting", value: ratings.batting, icon: "figure.cricket")
                        rating("Bowling", value: ratings.bowling, icon: "cricket.ball")
                        rating("Fielding", value: ratings.fielding, icon: "hand.raised")
                        Text("\(ratings.matches) completed matches · Starts at 50 / 50 / 50").font(.caption).foregroundStyle(Palette.muted)
                        Text("Ratings compare recorded performance with expectations based on opposition strength. Small samples produce smaller changes. Unused skills stay unchanged.").font(.caption).foregroundStyle(Palette.muted)
                    }.card()
                    ForEach(store.state.matches.filter { $0.status == .completed && ($0.teamAPlayers + $0.teamBPlayers).contains(playerID) }.sorted { $0.date > $1.date }) { match in
                        if let impact = season.matches[match.id]?.impacts.first(where: { $0.id == playerID }) {
                            NavigationLink { MatchDetailView(matchID: match.id) } label: { HStack { VStack(alignment: .leading, spacing: 5) { Text(match.title).font(.headline); Text(PerformanceNarrative.line(for: impact, match: match, playerName: store.state.playerName, ratings: season.ratings)).font(.caption).foregroundStyle(Palette.muted) }; Spacer(); Text(String(format: "%+.1f", impact.total)).font(.title3.bold()).foregroundStyle(Palette.green) }.card() }.buttonStyle(.plain)
                        }
                    }
                    if store.canManage {
                        Button("Remove player’s personal details", role: .destructive) { removeDetails = true }.font(.caption).padding(.top)
                        Text("Replaces their name with Former HCC player and clears their phone number. Historical scores are retained.").font(.caption).foregroundStyle(Palette.muted)
                    }
                }.padding(20)
            }.background(Palette.canvas).navigationTitle("Player profile").navigationBarTitleDisplayMode(.inline)
                .toolbar { if store.canManage { Button("Edit") { editing = true } } }
                .confirmationDialog("Remove this player’s name and phone from the club’s current data? Scores and ratings remain under an anonymous label.", isPresented: $removeDetails, titleVisibility: .visible) { Button("Remove personal details", role: .destructive) { store.removePersonalDetails(playerID: playerID) } }
                .sheet(isPresented: $editing) { PlayerForm(player: player) }
        }
    }
    private func careerHistory(_ season: SeasonAnalysis) -> [RatingChange] {
        store.state.matches.filter { $0.status == .completed }.sorted { $0.date == $1.date ? $0.id < $1.id : $0.date < $1.date }.compactMap { season.matches[$0.id]?.changes.first { $0.id == playerID } }
    }
    private func rating(_ title: String, value: Double, icon: String) -> some View {
        VStack(spacing: 8) { HStack { Label(title, systemImage: icon).font(.subheadline.bold()); Spacer(); Text(String(format: "%.1f", value)).font(.title3.bold().monospacedDigit()).foregroundStyle(Palette.green) }; ProgressView(value: value, total: 100).tint(Palette.green) }
    }
}
