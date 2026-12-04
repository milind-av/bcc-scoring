import Foundation

public enum AccessRole: String, Codable, CaseIterable, Sendable {
    case owner, admin, scorer, player
    public var canManage: Bool { self == .owner || self == .admin }
    public var canScore: Bool { self != .player }
    public var title: String { rawValue.capitalized }
}

public struct Player: Identifiable, Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var phone: String
    public var specialty: String
    /// Squad list override from the web app: true = always regular, false = always occasional, nil = by attendance.
    /// Kept here so syncing from the iPhone never drops it.
    public var regular: Bool?
    public init(id: String = UUID().uuidString, name: String, phone: String = "", specialty: String = "All-rounder", regular: Bool? = nil) {
        self.id = id; self.name = name; self.phone = phone; self.specialty = specialty; self.regular = regular
    }
    public var initials: String { name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased() }
}

public struct Team: Identifiable, Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var shortName: String
    public var color: String
    public var playerIDs: [String]
    public init(id: String = UUID().uuidString, name: String, shortName: String, color: String = "167D62", playerIDs: [String] = []) {
        self.id = id; self.name = name; self.shortName = shortName; self.color = color; self.playerIDs = playerIDs
    }
}

public enum Extra: String, Codable, CaseIterable, Sendable {
    case none, wide, noBall, bye, legBye
    public var title: String {
        switch self { case .none: "Runs"; case .wide: "Wide"; case .noBall: "No ball"; case .bye: "Byes"; case .legBye: "Leg byes" }
    }
    public var isLegal: Bool { self != .wide && self != .noBall }
}
public enum Dismissal: String, Codable, CaseIterable, Sendable {
    case bowled, caught, lbw, runOut, stumped, hitWicket
    public var title: String {
        switch self { case .lbw: "LBW"; case .runOut: "Run out"; case .hitWicket: "Hit wicket"; default: rawValue.capitalized }
    }
    public var creditsBowler: Bool { self != .runOut }
}

public enum FieldingKind: String, Codable, CaseIterable, Sendable {
    case catchTaken, brilliantCatch, droppedCatch, runOut, stumping, stop, brilliantStop, misfield
    public var title: String {
        switch self {
        case .catchTaken: "Catch"; case .brilliantCatch: "Brilliant catch"; case .droppedCatch: "Dropped catch"
        case .runOut: "Run out"; case .stumping: "Stumping"; case .stop: "Good stop"; case .brilliantStop: "Brilliant fielding"; case .misfield: "Misfield"
        }
    }
}
public struct FieldingCredit: Codable, Equatable, Sendable {
    public var playerID: String
    public var kind: FieldingKind
    public var runsSaved: Int
    public var runsCost: Int
    public init(playerID: String, kind: FieldingKind, runsSaved: Int = 0, runsCost: Int = 0) {
        self.playerID = playerID; self.kind = kind; self.runsSaved = runsSaved; self.runsCost = runsCost
    }
}
public struct CaptainCredit: Codable, Equatable, Sendable {
    public var fieldPlacement: Bool
    public var bowlingChange: Bool
    public init(fieldPlacement: Bool = false, bowlingChange: Bool = false) { self.fieldPlacement = fieldPlacement; self.bowlingChange = bowlingChange }
}
public struct Retirement: Identifiable, Codable, Equatable, Sendable {
    public var id: String = UUID().uuidString
    public var playerID: String
    public var hurt: Bool
    public var afterBallCount: Int
    public var previousStrikerID: String?
    public var previousNonStrikerID: String?
    public var previousBowlerID: String?
    public var returned: Bool = false
}
public struct KeeperChange: Codable, Equatable, Sendable {
    public var playerID: String
    public var afterBallCount: Int
}

public struct Delivery: Codable, Equatable, Sendable {
    public var batRuns: Int
    public var extra: Extra
    public var extraRuns: Int
    public var wicket: Dismissal?
    public var dismissedPlayerID: String?
    // No-ball byes/leg-byes: penalty stays a no ball; these runs don't go to the batter or bowler.
    public var noBallByes: Int
    public var noBallLegByes: Bool
    public var fielding: FieldingCredit?
    public var captainCredit: CaptainCredit?
    public init(batRuns: Int = 0, extra: Extra = .none, extraRuns: Int = 0, wicket: Dismissal? = nil, dismissedPlayerID: String? = nil, noBallByes: Int = 0, noBallLegByes: Bool = false, fielding: FieldingCredit? = nil, captainCredit: CaptainCredit? = nil) {
        self.batRuns = batRuns; self.extra = extra; self.extraRuns = extraRuns
        self.wicket = wicket; self.dismissedPlayerID = dismissedPlayerID; self.noBallByes = noBallByes; self.noBallLegByes = noBallLegByes; self.fielding = fielding; self.captainCredit = captainCredit
    }
    public var total: Int { batRuns + extraRuns + noBallByes }
    public var completedRuns: Int {
        switch extra {
        case .wide: max(0, extraRuns - 1)
        case .noBall: batRuns + noBallByes
        case .bye, .legBye: extraRuns
        case .none: batRuns
        }
    }
    public var label: String {
        if wicket != nil { return total == 0 ? "W" : "\(total)W" }
        switch extra {
        case .none: return batRuns == 0 ? "•" : "\(batRuns)"
        case .wide: return extraRuns == 1 ? "Wd" : "\(extraRuns)Wd"
        case .noBall: return total == 1 ? "Nb" : "\(total)Nb"
        case .bye: return "\(extraRuns)B"
        case .legBye: return "\(extraRuns)Lb"
        }
    }
}

public struct BallEvent: Identifiable, Codable, Equatable, Sendable {
    public var id: String
    public var strikerID: String
    public var nonStrikerID: String
    public var bowlerID: String
    public var delivery: Delivery
    public var timestamp: Double
    public init(strikerID: String, nonStrikerID: String, bowlerID: String, delivery: Delivery) {
        id = UUID().uuidString; self.strikerID = strikerID; self.nonStrikerID = nonStrikerID
        self.bowlerID = bowlerID; self.delivery = delivery; timestamp = Date().timeIntervalSince1970
    }
}

public struct Innings: Codable, Equatable, Sendable {
    public var battingTeamID: String
    public var bowlingTeamID: String
    public var strikerID: String?
    public var nonStrikerID: String?
    public var bowlerID: String?
    public var events: [BallEvent]
    public var retirements: [Retirement] = []
    public var keeperChanges: [KeeperChange] = []
    public var tacticalBowlingStarts: [Int]?
    public var keeperID: String? { keeperChanges.last?.playerID }
    public init(battingTeamID: String, bowlingTeamID: String, strikerID: String, nonStrikerID: String, bowlerID: String) {
        self.battingTeamID = battingTeamID; self.bowlingTeamID = bowlingTeamID
        self.strikerID = strikerID; self.nonStrikerID = nonStrikerID; self.bowlerID = bowlerID; events = []
    }
    public var runs: Int { events.reduce(0) { $0 + $1.delivery.total } }
    public var wickets: Int { events.filter { $0.delivery.wicket != nil }.count + retirements.filter { !$0.hurt }.count }
    public var legalBalls: Int { events.filter { $0.delivery.extra.isLegal }.count }
    public var overs: String { "\(legalBalls / 6).\(legalBalls % 6)" }
    public var currentOverBalls: Int { legalBalls % 6 }
    public var runRate: Double { legalBalls == 0 ? 0 : Double(runs) * 6 / Double(legalBalls) }
    public var extras: Int { events.reduce(0) { $0 + $1.delivery.extraRuns + $1.delivery.noBallByes } }
    public var dismissedIDs: Set<String> { Set(events.compactMap(\.delivery.dismissedPlayerID) + retirements.filter { !$0.hurt }.map(\.playerID)) }
    public var freeHit: Bool {
        for event in events.reversed() {
            if event.delivery.extra == .noBall { return true }
            if event.delivery.extra.isLegal { return false }
        }
        return false
    }
    public var lastOverBowlerID: String? {
        guard legalBalls > 0, legalBalls % 6 == 0 else { return nil }
        return events.last?.bowlerID
    }
    public var currentOver: [BallEvent] {
        var start = 0, balls = 0
        for (index, event) in events.enumerated() {
            if event.delivery.extra.isLegal { balls += 1 }
            if balls > 0 && balls % 6 == 0 && event.delivery.extra.isLegal { start = index + 1 }
        }
        return start == events.count ? Array(events.suffix(6)) : Array(events[start...])
    }
    public func batting(_ playerID: String) -> BattingFigures {
        let faced = events.filter { $0.strikerID == playerID }
        return BattingFigures(runs: faced.reduce(0) { $0 + $1.delivery.batRuns }, balls: faced.filter { $0.delivery.extra != .wide }.count,
            fours: faced.filter { $0.delivery.batRuns == 4 }.count, sixes: faced.filter { $0.delivery.batRuns == 6 }.count)
    }
    public func bowling(_ playerID: String) -> BowlingFigures {
        let bowled = events.filter { $0.bowlerID == playerID }
        let runs = bowled.reduce(0) { sum, e in sum + e.delivery.batRuns + ((e.delivery.extra == .wide || e.delivery.extra == .noBall) ? e.delivery.extraRuns : 0) }
        return BowlingFigures(balls: bowled.filter { $0.delivery.extra.isLegal }.count, runs: runs,
            wickets: bowled.filter { $0.delivery.wicket?.creditsBowler == true }.count)
    }
}
public struct BattingFigures: Equatable, Sendable {
    public var runs: Int; public var balls: Int; public var fours: Int; public var sixes: Int
    public var strikeRate: Double { balls == 0 ? 0 : Double(runs) * 100 / Double(balls) }
}
public struct BowlingFigures: Equatable, Sendable {
    public var balls: Int; public var runs: Int; public var wickets: Int
    public var overs: String { "\(balls / 6).\(balls % 6)" }
    public var economy: Double { balls == 0 ? 0 : Double(runs) * 6 / Double(balls) }
}
public enum MatchStatus: String, Codable, Sendable { case scheduled, live, inningsBreak, completed }
public struct CricketMatch: Identifiable, Codable, Equatable, Sendable {
    public var id: String
    public var shareToken: String
    public var title: String
    public var venue: String
    public var pitchNumber: String = ""
    public var groundAddress: String = ""
    public var mapsURL: String = ""
    public var date: Double
    public var oversLimit: Int
    public var teamAID: String
    public var teamBID: String
    public var teamAPlayers: [String]
    public var teamBPlayers: [String]
    public var battingFirstTeamID: String
    public var tossNote: String
    public var teamACaptainID: String?
    public var teamBCaptainID: String?
    public var status: MatchStatus
    public var innings: [Innings]
    public init(title: String, venue: String, oversLimit: Int, teamA: Team, teamB: Team, battingFirstTeamID: String, tossNote: String = "") {
        id = UUID().uuidString; shareToken = UUID().uuidString + UUID().uuidString
        self.title = title; self.venue = venue; self.oversLimit = oversLimit
        self.teamAID = teamA.id; self.teamBID = teamB.id; teamAPlayers = teamA.playerIDs; teamBPlayers = teamB.playerIDs
        self.battingFirstTeamID = battingFirstTeamID; self.tossNote = tossNote
        date = Date().timeIntervalSince1970; status = .scheduled; innings = []
    }
    public var groundMapsURL: URL? {
        if let url = URL(string: mapsURL), url.scheme == "https", ["google.com", "www.google.com", "maps.google.com", "maps.app.goo.gl", "goo.gl"].contains(url.host ?? "") { return url }
        let query = [venue, groundAddress].filter { !$0.isEmpty }.joined(separator: ", ")
        guard !query.isEmpty else { return nil }
        var components = URLComponents(string: "https://www.google.com/maps/search/")!
        components.queryItems = [URLQueryItem(name: "api", value: "1"), URLQueryItem(name: "query", value: query)]
        return components.url
    }
    public func captain(for teamID: String) -> String? { teamID == teamAID ? teamACaptainID : teamBCaptainID }
    public var currentInnings: Innings? { innings.last }
    public var target: Int? { innings.count == 2 ? innings[0].runs + 1 : nil }
    public func roster(for teamID: String) -> [String] { teamID == teamAID ? teamAPlayers : teamBPlayers }
    public var maxWickets: Int { max(1, roster(for: currentInnings?.battingTeamID ?? battingFirstTeamID).count - 1) }
    public var ballsRemaining: Int { max(0, oversLimit * 6 - (currentInnings?.legalBalls ?? 0)) }
    public var runsRequired: Int? { target.map { max(0, $0 - (currentInnings?.runs ?? 0)) } }
    public var requiredRate: Double? { guard let runsRequired, ballsRemaining > 0 else { return nil }; return Double(runsRequired) * 6 / Double(ballsRemaining) }
    public func result(teamName: (String) -> String) -> String {
        guard status == .completed, innings.count == 2 else { return status == .inningsBreak ? "Innings break" : "Match in progress" }
        let first = innings[0], second = innings[1]
        if second.runs > first.runs { return "\(teamName(second.battingTeamID)) won by \(maxWickets - second.wickets) wickets" }
        if second.runs == first.runs { return "Match tied" }
        return "\(teamName(first.battingTeamID)) won by \(first.runs - second.runs) runs"
    }
}
public struct ClubState: Codable, Equatable, Sendable {
    public var revision: Int
    public var players: [Player]
    public var teams: [Team]
    public var matches: [CricketMatch]
    public init(revision: Int = 0, players: [Player] = [], teams: [Team] = [], matches: [CricketMatch] = []) {
        self.revision = revision; self.players = players; self.teams = teams; self.matches = matches
    }
    public func playerName(_ id: String?) -> String { players.first { $0.id == id }?.name ?? "Select player" }
    public func team(_ id: String) -> Team? { teams.first { $0.id == id } }
    public func teamName(_ id: String) -> String { team(id)?.name ?? "Team" }
}
