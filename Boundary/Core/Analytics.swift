import Foundation

public struct OverPoint: Identifiable, Equatable, Sendable {
    public var over: Int; public var runs: Int; public var wickets: Int
    public var id: Int { over }
}
extension Innings {
    public var overScores: [OverPoint] {
        var legal = 0, runs = 0, wickets = 0, points: [OverPoint] = []
        for (index, e) in events.enumerated() {
            runs += e.delivery.total; if e.delivery.wicket != nil { wickets += 1 }
            wickets += retirements.filter { !$0.hurt && $0.afterBallCount == index }.count
            if e.delivery.extra.isLegal { legal += 1 }
            if e.delivery.extra.isLegal && legal % 6 == 0 { points.append(OverPoint(over: legal / 6, runs: runs, wickets: wickets)) }
        }
        return points
    }
    public var runsSaved: Int { events.reduce(0) { $0 + ($1.delivery.fielding?.runsSaved ?? 0) } }
}
public struct SkillRatings: Equatable, Sendable {
    public var batting: Double = 50
    public var bowling: Double = 50
    public var fielding: Double = 50
    public var matches: Int = 0
    public var career: Double = 50
    public var form: Double = 50
    public var mvpAwards: Int = 0
    public init() {}
}
public struct MatchImpact: Identifiable, Equatable, Sendable {
    public var id: String
    public var batting = 0.0
    public var bowling = 0.0
    public var fielding = 0.0
    public var captaincy = 0.0
    public var captainOpportunities = 0
    public var ballsFaced = 0
    public var ballsBowled = 0
    public var fieldingChances = 0
    public var runsSaved = 0
    public var drops = 0
    public var peerStrikeRate: Double?
    public var battingOpponent = 0.0
    public var bowlingOpponent = 0.0
    public var fieldingOpponent = 0.0
    public var total: Double { batting + bowling + fielding + captaincy }
}
public struct RatingChange: Identifiable, Sendable {
    public var id: String
    public var before: SkillRatings
    public var after: SkillRatings
}
public struct MatchAnalysis: Sendable {
    public var impacts: [MatchImpact]
    public var changes: [RatingChange]
}
public struct SeasonAnalysis: Sendable {
    public var ratings: [String: SkillRatings]
    public var matches: [String: MatchAnalysis]
}

/// HCC Impact v1. Deliberately transparent, recomputed from completed matches in date/id order.
/// Not a prediction of innate ability: these are small-club, evidence-weighted form ratings.
public enum RatingEngine {
    public static func season(_ state: ClubState) -> SeasonAnalysis {
        var ratings = Dictionary(uniqueKeysWithValues: state.players.map { ($0.id, SkillRatings()) })
        var analyses: [String: MatchAnalysis] = [:]
        for match in state.matches.filter({ $0.status == .completed }).sorted(by: { $0.date == $1.date ? $0.id < $1.id : $0.date < $1.date }) {
            let impacts = impact(match, ratings: ratings)
            let preMatchRatings = ratings
            var changes: [RatingChange] = []
            for impact in impacts {
                let before = ratings[impact.id] ?? SkillRatings()
                var after = before; after.matches += 1
                after.batting = update(before.batting, opponent: impact.ballsFaced > 0 ? impact.battingOpponent / Double(impact.ballsFaced) : 50, impact: impact.batting, exposure: impact.ballsFaced, scale: 8)
                after.bowling = update(before.bowling, opponent: impact.ballsBowled > 0 ? impact.bowlingOpponent / Double(impact.ballsBowled) : 50, impact: impact.bowling, exposure: impact.ballsBowled, scale: 8)
                after.fielding = update(before.fielding, opponent: impact.fieldingChances > 0 ? impact.fieldingOpponent / Double(impact.fieldingChances) : 50, impact: impact.fielding, exposure: impact.fieldingChances * 6, scale: 7)
                let opposition = match.roster(for: match.teamAPlayers.contains(impact.id) ? match.teamBID : match.teamAID)
                let opponentCareer = opposition.isEmpty ? 50 : opposition.reduce(0.0) { $0 + (preMatchRatings[$1]?.career ?? 50) } / Double(opposition.count)
                let evidence = impact.ballsFaced + impact.ballsBowled + impact.fieldingChances * 6 + min(6, impact.captainOpportunities)
                if evidence > 0 {
                    let confidence = Double(evidence) / (Double(evidence) + 24)
                    let performance = 1 / (1 + exp(-impact.total / 12))
                    after.career = min(100, max(0, before.career + 10 * confidence * (performance - expected(own: before.career, opponent: opponentCareer))))
                    let alpha = 0.30 * confidence
                    after.form = before.form * (1 - alpha) + performance * 100 * alpha
                }
                if impacts.first?.id == impact.id && impacts.first!.total > 0 { after.mvpAwards += 1 }
                ratings[impact.id] = after; changes.append(RatingChange(id: impact.id, before: before, after: after))
            }
            analyses[match.id] = MatchAnalysis(impacts: impacts, changes: changes)
        }
        return SeasonAnalysis(ratings: ratings, matches: analyses)
    }

    public static func expected(own: Double, opponent: Double) -> Double { 1 / (1 + pow(10, (opponent - own) / 40)) }
    private static func update(_ own: Double, opponent: Double, impact: Double, exposure: Int, scale: Double) -> Double {
        guard exposure > 0 else { return own }
        let actual = 1 / (1 + exp(-impact / scale))
        let confidence = Double(exposure) / (Double(exposure) + 18)
        let delta = 14 * confidence * (actual - expected(own: own, opponent: opponent))
        return min(100, max(0, own + delta))
    }

    public static func pitchContext(_ innings: Innings, excluding playerID: String, formatPar: Double) -> (par: Double, strikeRate: Double?) {
        let peers = innings.events.filter { $0.strikerID != playerID && $0.delivery.extra != .wide }
        guard !peers.isEmpty else { return (formatPar, nil) }
        let peerPerBall = Double(peers.reduce(0) { $0 + $1.delivery.batRuns }) / Double(peers.count)
        // At least 12 peer balls; at most 60% pitch adjustment. Shrink small samples toward format par.
        let weight = peers.count < 12 ? 0 : min(0.6, Double(peers.count) / (Double(peers.count) + 36))
        let bounded = max(0.4, min(2.5, peerPerBall))
        return (formatPar * (1 - weight) + bounded * weight, peerPerBall * 100)
    }

    public static func impact(_ match: CricketMatch, ratings: [String: SkillRatings] = [:]) -> [MatchImpact] {
        let ids = Array(Set(match.teamAPlayers + match.teamBPlayers)).sorted()
        var ledger = Dictionary(uniqueKeysWithValues: ids.map { ($0, MatchImpact(id: $0)) })
        // Baseline is format-specific, never inferred from a tiny sample of this game's outcomes.
        let parPerBall = match.oversLimit <= 10 ? 1.35 : match.oversLimit <= 20 ? 1.20 : 0.95
        let wicketValue = match.oversLimit <= 10 ? 6.0 : match.oversLimit <= 20 ? 9.0 : 13.0
        for (index, innings) in match.innings.enumerated() {
            var legal = 0, score = 0, wickets = 0
            for e in innings.events {
                let d = e.delivery
                let phase = Double(legal) / Double(max(1, match.oversLimit * 6))
                var leverage = 1.0 + (phase >= 0.75 ? 0.25 : phase < 0.25 ? 0.10 : 0)
                if index == 1 {
                    let needed = Double(max(0, match.innings[0].runs + 1 - score))
                    let remaining = Double(max(1, match.oversLimit * 6 - legal))
                    let chasePressure = min(0.3, max(0, (needed / remaining / parPerBall - 1) * 0.2))
                    leverage += chasePressure
                }
                let batRating = ratings[e.strikerID]?.batting ?? 50
                let bowlRating = ratings[e.bowlerID]?.bowling ?? 50
                let difficultyBat = 0.75 + 0.5 * (bowlRating / 100)
                let difficultyBowl = 0.75 + 0.5 * (batRating / 100)
                let faced = d.extra != .wide
                let teamRunCost = Double(d.batRuns + ((d.extra == .wide || d.extra == .noBall) ? d.extraRuns : 0))
                let peer = pitchContext(innings, excluding: e.strikerID, formatPar: parPerBall)
                ledger[e.strikerID]?.peerStrikeRate = peer.strikeRate
                var batting = Double(d.batRuns) - (faced ? peer.par : 0)
                var bowling = (d.extra.isLegal ? parPerBall : 0) - teamRunCost
                if d.extra.isLegal && d.total == 0 { bowling += 0.18 * (1 + Double(wickets) / 10) }
                if let out = d.dismissedPlayerID {
                    let batterRuns = innings.events.prefix(while: { $0.id != e.id }).filter { $0.strikerID == out }.reduce(0) { $0 + $1.delivery.batRuns }
                    let established = min(0.35, Double(batterRuns) / 100)
                    let value = wicketValue * (1 + established) * (1 - min(0.3, Double(wickets) * 0.03))
                    if out == e.strikerID { batting -= wicketValue * (d.wicket == .runOut ? 0.5 : 0.65) }
                    // Do not infer blame for a non-striker's run out.
                    if d.wicket?.creditsBowler == true { bowling += value * (d.wicket == .caught || d.wicket == .stumped ? 0.70 : 1.0) }
                }
                ledger[e.strikerID]?.batting += batting * leverage * difficultyBat
                if faced { ledger[e.strikerID]?.ballsFaced += 1; ledger[e.strikerID]?.battingOpponent += bowlRating }
                ledger[e.bowlerID]?.bowling += bowling * leverage * difficultyBowl
                // Include illegal balls in rating exposure because extras are evidence.
                ledger[e.bowlerID]?.ballsBowled += 1; ledger[e.bowlerID]?.bowlingOpponent += batRating
                var fieldValue = 0.0
                if let f = d.fielding {
                    fieldValue += Double(f.runsSaved - f.runsCost)
                    switch f.kind {
                    case .catchTaken: fieldValue += wicketValue * 0.3
                    case .brilliantCatch: fieldValue += wicketValue * 0.3 + 2
                    case .runOut: fieldValue += wicketValue * 0.85
                    case .stumping: fieldValue += wicketValue * 0.3
                    case .brilliantStop: fieldValue += 0.6
                    case .stop: fieldValue += 0.2
                    case .droppedCatch: fieldValue -= wicketValue * 0.40; ledger[f.playerID]?.drops += 1
                    case .misfield: break
                    }
                    ledger[f.playerID]?.fielding += fieldValue * leverage
                    ledger[f.playerID]?.fieldingChances += 1; ledger[f.playerID]?.fieldingOpponent += batRating
                    ledger[f.playerID]?.runsSaved += f.runsSaved
                }
                if let captain = match.captain(for: innings.bowlingTeamID), let credit = d.captainCredit {
                    // Captain credit is supplementary and intentionally capped per delivery.
                    var captainValue = credit.fieldPlacement ? max(-2, min(2, fieldValue * 0.30)) : 0
                    if credit.bowlingChange { captainValue += max(-1.2, min(1.8, bowling * 0.20)) }
                    ledger[captain]?.captainOpportunities += 1
                    ledger[captain]?.captaincy += captainValue * leverage
                }
                score += d.total; if d.wicket != nil { wickets += 1 }; if d.extra.isLegal { legal += 1 }
            }
            // Retired hurt has no penalty. Voluntary retired out carries a dismissal cost.
            for retirement in innings.retirements where !retirement.hurt { ledger[retirement.playerID]?.batting -= wicketValue * 0.65; ledger[retirement.playerID]?.ballsFaced += 1; ledger[retirement.playerID]?.battingOpponent += 50 }
        }
        return ledger.values.sorted { $0.total == $1.total ? $0.id < $1.id : $0.total > $1.total }
    }
}
