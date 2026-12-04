import SwiftUI

struct ScorecardView: View {
    @EnvironmentObject private var store: AppStore
    let match: CricketMatch
    var body: some View {
        VStack(spacing: 18) {
            if match.innings.isEmpty { EmptyCard(icon: "list.bullet.rectangle", title: "Ready when you are", message: "The scorecard fills in as deliveries are recorded.") }
            ForEach(Array(match.innings.enumerated()), id: \.offset) { index, innings in
                VStack(alignment: .leading, spacing: 16) {
                    HStack { Text(store.state.teamName(innings.battingTeamID)).font(.headline); Spacer(); Text("\(innings.runs)/\(innings.wickets)").font(.title3.bold()) }
                    Text("Innings \(index + 1) · \(innings.overs) overs · Extras \(innings.extras)").font(.caption).foregroundStyle(Palette.muted)
                    Divider()
                    HStack { Eyebrow(text: "Batting"); Spacer(); Text("R     B     4s     6s").font(.caption.bold()).foregroundStyle(Palette.muted) }
                    ForEach(match.roster(for: innings.battingTeamID), id: \.self) { id in
                        let figure = innings.batting(id)
                        let appeared = innings.events.contains { $0.strikerID == id || $0.nonStrikerID == id } || innings.strikerID == id || innings.nonStrikerID == id
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(store.state.playerName(id)).font(.subheadline).lineLimit(2)
                                Text(dismissal(id, innings: innings, appeared: appeared) + (appeared ? String(format: " · SR %.1f", figure.strikeRate) : "")).font(.system(size: 10)).foregroundStyle(Palette.muted)
                            }
                            Spacer(minLength: 6)
                            HStack(spacing: 0) {
                                Text(appeared ? "\(figure.runs)" : "—").bold().frame(width: 30, alignment: .trailing)
                                Text(appeared ? "\(figure.balls)" : "—").frame(width: 30, alignment: .trailing)
                                Text("\(figure.fours)").frame(width: 30, alignment: .trailing)
                                Text("\(figure.sixes)").frame(width: 30, alignment: .trailing)
                            }.font(.caption.monospacedDigit())
                        }
                    }
                    Divider()
                    HStack { Eyebrow(text: "Bowling"); Spacer(); Text("O         R         W").font(.caption.bold()).foregroundStyle(Palette.muted) }
                    ForEach(match.roster(for: innings.bowlingTeamID).filter { id in innings.events.contains { $0.bowlerID == id } }, id: \.self) { id in
                        let figure = innings.bowling(id)
                        HStack { Text(store.state.playerName(id)).font(.subheadline); Spacer(); Text(figure.overs).font(.caption.monospacedDigit()).frame(width: 36, alignment: .trailing); Text("\(figure.runs)").font(.caption.monospacedDigit()).frame(width: 36, alignment: .trailing); Text("\(figure.wickets)").font(.caption.bold().monospacedDigit()).frame(width: 28, alignment: .trailing) }
                    }
                }.card()
            }
        }
    }
    private func dismissal(_ id: String, innings: Innings, appeared: Bool) -> String {
        if let event = innings.events.first(where: { $0.delivery.dismissedPlayerID == id }), let wicket = event.delivery.wicket {
            return wicket == .runOut ? "run out" + (event.delivery.fielding.map { " (\(store.state.playerName($0.playerID)))" } ?? "") : "\(wicket.title.lowercased()) b \(store.state.playerName(event.bowlerID))"
        }
        if let retired = innings.retirements.last(where: { $0.playerID == id }), !retired.returned { return retired.hurt ? "retired hurt" : "retired out" }
        return appeared ? "not out" : "yet to bat"
    }
}
struct BallHistoryView: View {
    @EnvironmentObject private var store: AppStore
    let match: CricketMatch
    var body: some View {
        VStack(spacing: 18) {
            if match.innings.isEmpty { EmptyCard(icon: "cricket.ball", title: "No deliveries yet", message: "Every recorded delivery will appear here.") }
            ForEach(Array(match.innings.enumerated().reversed()), id: \.offset) { index, innings in
                VStack(alignment: .leading, spacing: 16) {
                    Eyebrow(text: "Innings \(index + 1) · \(store.state.teamName(innings.battingTeamID))")
                    ForEach(labelled(innings).reversed(), id: \.event.id) { item in
                        HStack(spacing: 12) {
                            Text(item.over).font(.caption.monospacedDigit()).foregroundStyle(Palette.muted).frame(width: 32)
                            BallChip(delivery: item.event.delivery)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(store.state.playerName(item.event.strikerID)).font(.subheadline.weight(.semibold))
                                Text("\(store.state.playerName(item.event.bowlerID)) · \(item.event.delivery.wicket?.title ?? item.event.delivery.extra.title)").font(.caption).foregroundStyle(Palette.muted)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                }.card()
            }
        }
    }
    private struct Labelled { var over: String; var event: BallEvent }
    private func labelled(_ innings: Innings) -> [Labelled] {
        var legal = 0
        return innings.events.map { event in
            let over = "\(legal / 6).\(legal % 6 + 1)"; if event.delivery.extra.isLegal { legal += 1 }
            return Labelled(over: over, event: event)
        }
    }
}
