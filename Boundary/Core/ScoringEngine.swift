import Foundation

public struct ScoringError: LocalizedError, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

public enum ScoringEngine {
    public static func beginInnings(_ match: inout CricketMatch, striker: String, nonStriker: String, bowler: String) throws {
        guard match.status == .scheduled || match.status == .inningsBreak else { throw ScoringError("This match is already underway.") }
        let batting = match.innings.isEmpty ? match.battingFirstTeamID : (match.battingFirstTeamID == match.teamAID ? match.teamBID : match.teamAID)
        let bowling = batting == match.teamAID ? match.teamBID : match.teamAID
        guard striker != nonStriker, match.roster(for: batting).contains(striker), match.roster(for: batting).contains(nonStriker), match.roster(for: bowling).contains(bowler) else {
            throw ScoringError("Choose two different batters and a bowler from the opposing team.")
        }
        match.innings.append(Innings(battingTeamID: batting, bowlingTeamID: bowling, strikerID: striker, nonStrikerID: nonStriker, bowlerID: bowler))
        match.status = .live
    }

    public static func selectBatter(_ match: inout CricketMatch, playerID: String, atStrikerEnd: Bool) throws {
        guard match.status == .live, var innings = match.innings.last else { throw ScoringError("Start the innings first.") }
        guard match.roster(for: innings.battingTeamID).contains(playerID), !innings.dismissedIDs.contains(playerID),
              playerID != innings.strikerID, playerID != innings.nonStrikerID,
              (atStrikerEnd ? innings.strikerID : innings.nonStrikerID) == nil else { throw ScoringError("Choose an available batter for the empty end.") }
        for index in innings.retirements.indices where innings.retirements[index].playerID == playerID && innings.retirements[index].hurt { innings.retirements[index].returned = true }
        if atStrikerEnd { innings.strikerID = playerID } else { innings.nonStrikerID = playerID }
        match.innings[match.innings.count - 1] = innings
    }

    public static func selectBowler(_ match: inout CricketMatch, playerID: String, tactical: Bool = false) throws {
        guard match.status == .live, var innings = match.innings.last else { throw ScoringError("Start the innings first.") }
        guard match.roster(for: innings.bowlingTeamID).contains(playerID), innings.lastOverBowlerID != playerID, innings.keeperID != playerID else {
            throw ScoringError("Choose a different bowler for the next over.")
        }
        guard innings.legalBalls % 6 == 0 else { throw ScoringError("Change bowlers at the end of an over.") }
        // Once an illegal ball has been delivered in an over, that over belongs to its bowler.
        if let last = innings.events.last, !last.delivery.extra.isLegal { throw ScoringError("The current bowler has already started this over.") }
        if tactical { innings.tacticalBowlingStarts = (innings.tacticalBowlingStarts ?? []) + [innings.events.count] }
        innings.bowlerID = playerID; match.innings[match.innings.count - 1] = innings
    }

    public static func swapStrike(_ match: inout CricketMatch) throws {
        guard match.status == .live, var innings = match.innings.last else { throw ScoringError("Start the innings first.") }
        let old = innings.strikerID; innings.strikerID = innings.nonStrikerID; innings.nonStrikerID = old
        match.innings[match.innings.count - 1] = innings
    }

    public static func score(_ match: inout CricketMatch, delivery input: Delivery) throws {
        var delivery = input
        guard match.status == .live, var innings = match.innings.last else { throw ScoringError("This innings is not live.") }
        guard let striker = innings.strikerID, let nonStriker = innings.nonStrikerID, let bowler = innings.bowlerID else {
            throw ScoringError("Select the next batter or bowler before scoring.")
        }
        if let start = innings.tacticalBowlingStarts?.last, start <= innings.events.count {
            let spell = innings.events.dropFirst(start)
            if spell.allSatisfy({ $0.bowlerID == bowler }), spell.filter({ $0.delivery.extra.isLegal }).count < 6 {
                delivery.captainCredit = CaptainCredit(fieldPlacement: delivery.captainCredit?.fieldPlacement ?? false, bowlingChange: true)
            }
        }
        try validate(delivery, innings: innings)
        if let fielding = delivery.fielding {
            guard match.roster(for: innings.bowlingTeamID).contains(fielding.playerID), fielding.playerID != bowler || ![.stumping].contains(fielding.kind),
                  (0...6).contains(fielding.runsSaved), (0...6).contains(fielding.runsCost),
                  fielding.runsSaved == 0 || fielding.runsCost == 0 else { throw ScoringError("Choose a valid fielder and 0–6 runs saved or cost.") }
            if fielding.kind == .stumping && fielding.playerID != innings.keeperID { throw ScoringError("Credit the current wicketkeeper for a stumping. Change the keeper first if needed.") }
            if [.catchTaken, .brilliantCatch].contains(fielding.kind) && delivery.wicket != .caught { throw ScoringError("A catch credit needs a caught dismissal.") }
            if fielding.kind == .runOut && delivery.wicket != .runOut { throw ScoringError("A run-out credit needs a run-out dismissal.") }
            if fielding.kind == .stumping && delivery.wicket != .stumped { throw ScoringError("A stumping credit needs a stumped dismissal.") }
            if fielding.kind == .droppedCatch && delivery.wicket != nil { throw ScoringError("Record a dropped catch on a delivery without a wicket.") }
            if [.droppedCatch, .misfield].contains(fielding.kind) && fielding.runsSaved > 0 { throw ScoringError("Use runs cost for a drop or misfield.") }
            if ![.droppedCatch, .misfield].contains(fielding.kind) && fielding.runsCost > 0 { throw ScoringError("Use runs saved for successful fielding.") }
        }
        if delivery.captainCredit?.fieldPlacement == true && delivery.fielding == nil { throw ScoringError("Record the fielding action that supports this field-placement credit.") }
        if delivery.captainCredit?.bowlingChange == true {
            let spellBalls = innings.events.reversed().prefix(while: { $0.bowlerID == bowler }).filter { $0.delivery.extra.isLegal }.count
            guard spellBalls < 6 else { throw ScoringError("Bowling-change credit applies only during the first over of a spell.") }
        }
        let event = BallEvent(strikerID: striker, nonStrikerID: nonStriker, bowlerID: bowler, delivery: delivery)
        innings.events.append(event)
        if delivery.completedRuns % 2 == 1 {
            innings.strikerID = nonStriker; innings.nonStrikerID = striker
        }
        if let dismissed = delivery.dismissedPlayerID {
            if innings.strikerID == dismissed { innings.strikerID = nil }
            if innings.nonStrikerID == dismissed { innings.nonStrikerID = nil }
        }
        if delivery.extra.isLegal && innings.legalBalls % 6 == 0 {
            let old = innings.strikerID; innings.strikerID = innings.nonStrikerID; innings.nonStrikerID = old
            innings.bowlerID = nil
        }
        match.innings[match.innings.count - 1] = innings
        let ended = innings.wickets >= match.maxWickets || innings.legalBalls >= match.oversLimit * 6 || (match.target.map { innings.runs >= $0 } ?? false)
        if ended { match.status = match.innings.count == 1 ? .inningsBreak : .completed }
    }

    private static func validate(_ d: Delivery, innings: Innings) throws {
        guard (0...6).contains(d.batRuns), (0...10).contains(d.extraRuns), (0...6).contains(d.noBallByes) else { throw ScoringError("Runs are outside the supported range.") }
        guard d.extra == .none ? d.extraRuns == 0 : d.extraRuns >= 1 else { throw ScoringError("Include the extra run or choose a regular delivery.") }
        guard d.extra == .none || d.extra == .noBall || d.batRuns == 0 else { throw ScoringError("Wides, byes and leg byes cannot include bat runs.") }
        guard d.extra == .noBall || d.noBallByes == 0, d.extra != .noBall || d.extraRuns == 1,
              d.noBallByes == 0 || d.batRuns == 0 else { throw ScoringError("A no ball has one penalty run, plus bat runs or byes.") }
        guard (d.wicket == nil) == (d.dismissedPlayerID == nil) else { throw ScoringError("Choose the dismissed batter.") }
        if let wicket = d.wicket, let out = d.dismissedPlayerID {
            guard out == innings.strikerID || out == innings.nonStrikerID else { throw ScoringError("Only a batter on the field can be dismissed.") }
            if wicket != .runOut && out != innings.strikerID { throw ScoringError("Only a run out can dismiss the non-striker.") }
            if (d.extra == .noBall || innings.freeHit) && wicket != .runOut { throw ScoringError("Only a run out is supported on a no ball or free hit.") }
            if d.extra == .wide && ![.runOut, .stumped, .hitWicket].contains(wicket) { throw ScoringError("That dismissal is not valid on a wide.") }
            if wicket != .runOut && (d.batRuns > 0 || d.noBallByes > 0 || (d.extra != .wide && d.extraRuns > 0)) { throw ScoringError("Only a run out can include completed runs.") }
            if wicket != .runOut && d.extra == .wide && d.extraRuns != 1 { throw ScoringError("Use a single wide for this dismissal.") }
        }
    }

    public static func changeKeeper(_ match: inout CricketMatch, playerID: String) throws {
        guard match.status == .live, var innings = match.innings.last,
              match.roster(for: innings.bowlingTeamID).contains(playerID), playerID != innings.bowlerID else { throw ScoringError("Choose a keeper from the fielding team, different from the current bowler.") }
        innings.keeperChanges.append(KeeperChange(playerID: playerID, afterBallCount: innings.events.count))
        match.innings[match.innings.count - 1] = innings
    }

    public static func retire(_ match: inout CricketMatch, playerID: String, hurt: Bool) throws {
        guard match.status == .live, var innings = match.innings.last, playerID == innings.strikerID || playerID == innings.nonStrikerID else { throw ScoringError("Choose a batter currently at the crease.") }
        innings.retirements.append(Retirement(playerID: playerID, hurt: hurt, afterBallCount: innings.events.count, previousStrikerID: innings.strikerID, previousNonStrikerID: innings.nonStrikerID, previousBowlerID: innings.bowlerID))
        if innings.strikerID == playerID { innings.strikerID = nil } else { innings.nonStrikerID = nil }
        match.innings[match.innings.count - 1] = innings
        if innings.wickets >= match.maxWickets { match.status = match.innings.count == 1 ? .inningsBreak : .completed }
    }

    public static func endInnings(_ match: inout CricketMatch) throws {
        guard match.status == .live else { throw ScoringError("This innings is not live.") }
        match.status = match.innings.count == 1 ? .inningsBreak : .completed
    }

    public static func undo(_ match: inout CricketMatch) throws {
        // A newly opened, empty second innings can be removed to correct the first innings.
        if match.innings.count == 2 && match.innings[1].events.isEmpty { match.innings.removeLast() }
        guard var innings = match.innings.last else { throw ScoringError("There are no scoring actions to undo.") }
        if let retirement = innings.retirements.last, retirement.afterBallCount == innings.events.count {
            innings.retirements.removeLast(); innings.strikerID = retirement.previousStrikerID; innings.nonStrikerID = retirement.previousNonStrikerID; innings.bowlerID = retirement.previousBowlerID
            match.innings[match.innings.count - 1] = innings; match.status = .live; return
        }
        guard let last = innings.events.popLast() else { throw ScoringError("There are no deliveries to undo.") }
        innings.tacticalBowlingStarts?.removeAll { $0 > innings.events.count }
        innings.keeperChanges.removeAll { $0.afterBallCount > innings.events.count }
        innings.strikerID = last.strikerID; innings.nonStrikerID = last.nonStrikerID; innings.bowlerID = last.bowlerID
        match.innings[match.innings.count - 1] = innings
        match.status = .live
    }
}
