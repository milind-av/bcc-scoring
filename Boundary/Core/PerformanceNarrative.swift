import Foundation

public enum PerformanceNarrative {
    public static func line(for impact: MatchImpact, match: CricketMatch, playerName: (String) -> String, ratings: [String: SkillRatings] = [:]) -> String {
        var parts: [String] = []
        let battingInnings = match.innings.first { match.roster(for: $0.battingTeamID).contains(impact.id) }
        if impact.ballsFaced > 0, let innings = battingInnings {
            let f = innings.batting(impact.id)
            let assessment = impact.batting > 1.5 ? "above-par batting" : impact.batting < -1.5 ? "below-par batting" : "steady batting"
            var description = String(format: "\(assessment) (\(f.runs) off \(f.balls), SR %.1f", f.strikeRate)
            if let peer = impact.peerStrikeRate { description += String(format: "; other batters %.1f", peer) }
            description += ")"
            parts.append(description)
        }
        if impact.ballsBowled > 0, let innings = match.innings.first(where: { match.roster(for: $0.bowlingTeamID).contains(impact.id) }) {
            let f = innings.bowling(impact.id)
            let assessment = impact.bowling > 1.5 ? "strong bowling" : impact.bowling < -1.5 ? "expensive bowling" : "steady bowling"
            var text = "\(assessment) (\(f.wickets)/\(f.runs))"
            let wickets = innings.events.filter { $0.bowlerID == impact.id && $0.delivery.wicket?.creditsBowler == true }
            if let key = wickets.max(by: { a, b in
                let aID = a.delivery.dismissedPlayerID ?? "", bID = b.delivery.dismissedPlayerID ?? ""
                return (ratings[aID]?.batting ?? 50) + Double(innings.batting(aID).runs) * 0.25 < (ratings[bID]?.batting ?? 50) + Double(innings.batting(bID).runs) * 0.25
            }), let id = key.delivery.dismissedPlayerID { text += ", dismissing \(playerName(id)) (\(innings.batting(id).runs))" }
            parts.append(text)
        }
        if impact.fieldingChances > 0 {
            let events = match.innings.flatMap(\.events).compactMap(\.delivery.fielding).filter { $0.playerID == impact.id }
            let catches = events.filter { $0.kind == .catchTaken || $0.kind == .brilliantCatch }.count
            let cost = events.reduce(0) { $0 + $1.runsCost }
            var details: [String] = []
            if catches > 0 { details.append("\(catches) catch\(catches == 1 ? "" : "es")") }
            if impact.runsSaved > 0 { details.append("\(impact.runsSaved) runs saved") }
            if impact.drops > 0 { details.append("\(impact.drops) dropped catch\(impact.drops == 1 ? "" : "es")") }
            if cost > 0 { details.append("\(cost) runs cost") }
            let runOuts = events.filter { $0.kind == .runOut || $0.kind == .stumping }.count
            if runOuts > 0 { details.append("\(runOuts) fielding dismissal\(runOuts == 1 ? "" : "s")") }
            parts.append(details.isEmpty ? "recorded fielding impact" : details.joined(separator: ", "))
        }
        if abs(impact.captaincy) > 0.05 { parts.append(String(format: "captain decisions %+.1f", impact.captaincy)) }
        if parts.isEmpty { return "No batting, bowling or fielding evidence recorded; impact 0.0." }
        return parts.joined(separator: "; ").prefix(1).uppercased() + parts.joined(separator: "; ").dropFirst() + String(format: " — impact %+.1f.", impact.total)
    }
}
