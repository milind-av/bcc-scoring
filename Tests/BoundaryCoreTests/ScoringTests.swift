import XCTest
@testable import BoundaryCore

final class ScoringTests: XCTestCase {
    func match(overs: Int = 2) -> CricketMatch {
        let a = Team(id: "a", name: "A", shortName: "AA", playerIDs: ["a1", "a2", "a3", "a4"])
        let b = Team(id: "b", name: "B", shortName: "BB", playerIDs: ["b1", "b2", "b3", "b4"])
        var m = CricketMatch(title: "Test", venue: "Ground", oversLimit: overs, teamA: a, teamB: b, battingFirstTeamID: "a")
        try! ScoringEngine.beginInnings(&m, striker: "a1", nonStriker: "a2", bowler: "b1")
        return m
    }
    func testOddRunAndEndOfOverRotateStrike() throws {
        var m = match()
        try ScoringEngine.score(&m, delivery: Delivery(batRuns: 1))
        XCTAssertEqual(m.currentInnings?.strikerID, "a2")
        for _ in 0..<5 { try ScoringEngine.score(&m, delivery: Delivery()) }
        XCTAssertEqual(m.currentInnings?.strikerID, "a1")
        XCTAssertNil(m.currentInnings?.bowlerID)
        XCTAssertThrowsError(try ScoringEngine.selectBowler(&m, playerID: "b1"))
        try ScoringEngine.selectBowler(&m, playerID: "b2")
        XCTAssertEqual(m.currentInnings?.bowlerID, "b2")
    }
    func testExtrasFreeHitSurvivesWideAndByesExcludedFromBowler() throws {
        var m = match()
        try ScoringEngine.score(&m, delivery: Delivery(batRuns: 4, extra: .noBall, extraRuns: 1))
        XCTAssertEqual(m.currentInnings?.runs, 5); XCTAssertEqual(m.currentInnings?.legalBalls, 0); XCTAssertTrue(m.currentInnings!.freeHit)
        try ScoringEngine.score(&m, delivery: Delivery(extra: .wide, extraRuns: 1))
        XCTAssertTrue(m.currentInnings!.freeHit)
        XCTAssertThrowsError(try ScoringEngine.score(&m, delivery: Delivery(wicket: .bowled, dismissedPlayerID: "a1")))
        try ScoringEngine.score(&m, delivery: Delivery(extra: .bye, extraRuns: 2))
        XCTAssertFalse(m.currentInnings!.freeHit); XCTAssertEqual(m.currentInnings?.runs, 8)
        XCTAssertEqual(m.currentInnings?.bowling("b1").runs, 6)
    }
    func testWideCompletedRunRotatesStrike() throws {
        var m = match(); try ScoringEngine.score(&m, delivery: Delivery(extra: .wide, extraRuns: 2))
        XCTAssertEqual(m.currentInnings?.strikerID, "a2"); XCTAssertEqual(m.currentInnings?.legalBalls, 0)
    }
    func testNoBallByesAccounting() throws {
        var m = match(); try ScoringEngine.score(&m, delivery: Delivery(extra: .noBall, extraRuns: 1, noBallByes: 3))
        XCTAssertEqual(m.currentInnings?.runs, 4); XCTAssertEqual(m.currentInnings?.extras, 4)
        XCTAssertEqual(m.currentInnings?.batting("a1").runs, 0); XCTAssertEqual(m.currentInnings?.bowling("b1").runs, 1)
        XCTAssertEqual(m.currentInnings?.strikerID, "a2")
    }
    func testWicketSelectionAndUndoRestorePlayers() throws {
        var m = match(); try ScoringEngine.score(&m, delivery: Delivery(wicket: .bowled, dismissedPlayerID: "a1"))
        XCTAssertNil(m.currentInnings?.strikerID)
        XCTAssertThrowsError(try ScoringEngine.score(&m, delivery: Delivery()))
        XCTAssertThrowsError(try ScoringEngine.selectBatter(&m, playerID: "a1", atStrikerEnd: true))
        try ScoringEngine.selectBatter(&m, playerID: "a3", atStrikerEnd: true)
        try ScoringEngine.undo(&m)
        XCTAssertEqual(m.currentInnings?.strikerID, "a1"); XCTAssertEqual(m.currentInnings?.wickets, 0)
    }
    func testNonStrikerRunOutDoesNotCreditBowler() throws {
        var m = match(); try ScoringEngine.score(&m, delivery: Delivery(batRuns: 1, wicket: .runOut, dismissedPlayerID: "a2"))
        XCTAssertNil(m.currentInnings?.strikerID); XCTAssertEqual(m.currentInnings?.nonStrikerID, "a1")
        XCTAssertEqual(m.currentInnings?.wickets, 1); XCTAssertEqual(m.currentInnings?.bowling("b1").wickets, 0)
    }
    func testRetiredHurtCanReturnAndUndoRetirement() throws {
        var m = match(); try ScoringEngine.retire(&m, playerID: "a1", hurt: true)
        XCTAssertEqual(m.currentInnings?.wickets, 0); XCTAssertNil(m.currentInnings?.strikerID)
        try ScoringEngine.selectBatter(&m, playerID: "a1", atStrikerEnd: true)
        XCTAssertTrue(m.currentInnings!.retirements[0].returned)
        try ScoringEngine.undo(&m); XCTAssertEqual(m.currentInnings?.retirements.count, 0); XCTAssertEqual(m.currentInnings?.strikerID, "a1")
    }
    func testRetiredOutCannotReturn() throws {
        var m = match(); try ScoringEngine.retire(&m, playerID: "a1", hurt: false)
        XCTAssertEqual(m.currentInnings?.wickets, 1)
        XCTAssertThrowsError(try ScoringEngine.selectBatter(&m, playerID: "a1", atStrikerEnd: true))
    }
    func testKeeperChangeAndStumpingCredit() throws {
        var m = match(); XCTAssertThrowsError(try ScoringEngine.changeKeeper(&m, playerID: "b1"))
        try ScoringEngine.changeKeeper(&m, playerID: "b4")
        try ScoringEngine.score(&m, delivery: Delivery(extra: .wide, extraRuns: 1, wicket: .stumped, dismissedPlayerID: "a1", fielding: FieldingCredit(playerID: "b4", kind: .stumping)))
        XCTAssertEqual(m.currentInnings?.keeperID, "b4"); XCTAssertEqual(m.currentInnings?.wickets, 1); XCTAssertEqual(m.currentInnings?.legalBalls, 0)
    }
    func testDropAndSavedRunsDoNotAlterActualScore() throws {
        var m = match(); try ScoringEngine.score(&m, delivery: Delivery(batRuns: 1, fielding: FieldingCredit(playerID: "b3", kind: .droppedCatch, runsCost: 1)))
        try ScoringEngine.score(&m, delivery: Delivery(fielding: FieldingCredit(playerID: "b4", kind: .brilliantStop, runsSaved: 4)))
        XCTAssertEqual(m.currentInnings?.runs, 1); XCTAssertEqual(m.currentInnings?.runsSaved, 4)
        let impacts = RatingEngine.impact(m)
        XCTAssertLessThan(impacts.first { $0.id == "b3" }!.fielding, 0)
        XCTAssertGreaterThan(impacts.first { $0.id == "b4" }!.fielding, 0)
    }
    func testInvalidDeliveryAndFieldingAreRejectedWithoutMutation() {
        var m = match(); let before = m
        for d in [Delivery(batRuns: -1), Delivery(extra: .wide), Delivery(batRuns: 2, extra: .bye, extraRuns: 1), Delivery(extra: .noBall, extraRuns: 2), Delivery(fielding: FieldingCredit(playerID: "a1", kind: .stop)), Delivery(fielding: FieldingCredit(playerID: "b3", kind: .catchTaken))] {
            XCTAssertThrowsError(try ScoringEngine.score(&m, delivery: d)); XCTAssertEqual(m, before)
        }
    }
    func testInningsCompletionChaseAndUndoWinningBall() throws {
        var m = match(overs: 1)
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery()) }
        XCTAssertEqual(m.status, .inningsBreak)
        try ScoringEngine.beginInnings(&m, striker: "b1", nonStriker: "b2", bowler: "a1")
        XCTAssertEqual(m.target, 1)
        try ScoringEngine.score(&m, delivery: Delivery(batRuns: 4))
        XCTAssertEqual(m.status, .completed); XCTAssertEqual(m.result(teamName: { $0 }), "b won by 3 wickets")
        try ScoringEngine.undo(&m); XCTAssertEqual(m.status, .live); XCTAssertEqual(m.currentInnings?.runs, 0)
    }
    func testUndoAfterOpeningChaseRestoresFirstInnings() throws {
        var m = match(overs: 1); for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery()) }
        try ScoringEngine.beginInnings(&m, striker: "b1", nonStriker: "b2", bowler: "a1")
        try ScoringEngine.undo(&m)
        XCTAssertEqual(m.innings.count, 1); XCTAssertEqual(m.status, .live); XCTAssertEqual(m.currentInnings?.legalBalls, 5)
    }
    func testAllOutAndTie() throws {
        var m = match()
        for id in ["a1", "a3", "a4"] {
            if m.currentInnings?.strikerID == nil { try ScoringEngine.selectBatter(&m, playerID: id, atStrikerEnd: true) }
            try ScoringEngine.score(&m, delivery: Delivery(wicket: .bowled, dismissedPlayerID: id))
        }
        XCTAssertEqual(m.status, .inningsBreak)
        try ScoringEngine.beginInnings(&m, striker: "b1", nonStriker: "b2", bowler: "a1")
        try ScoringEngine.endInnings(&m); XCTAssertEqual(m.result(teamName: { $0 }), "Match tied")
    }
    func testEndOfOverCumulativeScores() throws {
        var m = match(); for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery(batRuns: 1)) }
        try ScoringEngine.selectBowler(&m, playerID: "b2")
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery(batRuns: 2)) }
        XCTAssertEqual(m.currentInnings?.overScores, [OverPoint(over: 1, runs: 6, wickets: 0), OverPoint(over: 2, runs: 18, wickets: 0)])
    }
    func testCaptainCreditRequiresEvidenceAndIsSeparate() throws {
        var m = match(); m.teamBCaptainID = "b2"
        XCTAssertThrowsError(try ScoringEngine.score(&m, delivery: Delivery(captainCredit: CaptainCredit(fieldPlacement: true))))
        try ScoringEngine.score(&m, delivery: Delivery(fielding: FieldingCredit(playerID: "b3", kind: .brilliantStop, runsSaved: 4), captainCredit: CaptainCredit(fieldPlacement: true, bowlingChange: true)))
        let captain = RatingEngine.impact(m).first { $0.id == "b2" }!
        XCTAssertGreaterThan(captain.captaincy, 0); XCTAssertEqual(captain.batting, 0); XCTAssertEqual(captain.bowling, 0)
    }
    func testDemoIsPlayableAndCodable() throws {
        let demo = DemoData.make(); XCTAssertEqual(demo.players.count, 22)
        XCTAssertEqual(try JSONDecoder().decode(ClubState.self, from: JSONEncoder().encode(demo)), demo)
        XCTAssertEqual(demo.matches[0].currentInnings?.legalBalls, 10)
    }
    func testAccessRoles() { XCTAssertTrue(AccessRole.owner.canManage); XCTAssertTrue(AccessRole.admin.canScore); XCTAssertFalse(AccessRole.scorer.canManage); XCTAssertFalse(AccessRole.player.canScore) }
    func testExpectedScoreSymmetry() { XCTAssertEqual(RatingEngine.expected(own: 50, opponent: 50), 0.5); XCTAssertGreaterThan(RatingEngine.expected(own: 70, opponent: 50), 0.5) }
    func testRatingsOnlyChangeForCompletedMatchesAndUsedSkills() {
        let demo = DemoData.make(), season = RatingEngine.season(demo)
        XCTAssertTrue(season.ratings.values.allSatisfy { $0 == SkillRatings() })
    }
    func testCrossPlatformRatingsParityAndNarratives() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let state = try JSONDecoder().decode(ClubState.self, from: Data(contentsOf: root.appendingPathComponent("backend/tests/fixtures/club.json")))
        let expected = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("backend/tests/fixtures/expected-analytics.json"))) as? [String: Any])
        let season = RatingEngine.season(state)
        let ratings = try XCTUnwrap(expected["ratings"] as? [String: [String: Any]])
        for (id, r) in season.ratings {
            XCTAssertEqual(r.batting, ratings[id]!["batting"] as! Double, accuracy: 1e-9)
            XCTAssertEqual(r.bowling, ratings[id]!["bowling"] as! Double, accuracy: 1e-9)
            XCTAssertEqual(r.fielding, ratings[id]!["fielding"] as! Double, accuracy: 1e-9)
            XCTAssertEqual(r.career, ratings[id]!["career"] as! Double, accuracy: 1e-9)
            XCTAssertEqual(r.form, ratings[id]!["form"] as! Double, accuracy: 1e-9)
            XCTAssertTrue((0...100).contains(r.batting)); XCTAssertTrue((0...100).contains(r.bowling)); XCTAssertTrue((0...100).contains(r.fielding))
        }
        XCTAssertEqual(season.ratings, RatingEngine.season(state).ratings)
        let first = try XCTUnwrap(season.matches[state.matches[0].id]?.impacts.first)
        let narrative = PerformanceNarrative.line(for: first, match: state.matches[0], playerName: state.playerName, ratings: season.ratings)
        XCTAssertTrue(narrative.contains("impact")); XCTAssertFalse(narrative.contains("\n"))
        XCTAssertEqual(season.ratings["player-5"]?.batting, 50)
    }
    func testTacticalBowlingChangeCreditsWholeFirstOver() throws {
        var m = match(); m.teamBCaptainID = "b4"
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery()) }
        try ScoringEngine.selectBowler(&m, playerID: "b2", tactical: true)
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery()) }
        XCTAssertTrue(m.currentInnings!.events.suffix(6).allSatisfy { $0.delivery.captainCredit?.bowlingChange == true })
        XCTAssertGreaterThan(RatingEngine.impact(m).first { $0.id == "b4" }!.captaincy, 0)
    }
    func testManualGroundURLAndInitialRatings() {
        var m = match(); m.venue = "Memorial Park"; m.groundAddress = "Houston, TX"; m.pitchNumber = "3"
        XCTAssertTrue(m.groundMapsURL!.absoluteString.contains("google.com/maps/search"))
        XCTAssertTrue(m.groundMapsURL!.absoluteString.contains("Houston"))
        m.mapsURL = "https://maps.app.goo.gl/example"; XCTAssertEqual(m.groundMapsURL!.absoluteString, m.mapsURL)
        m.mapsURL = "https://attacker.example"; XCTAssertTrue(m.groundMapsURL!.absoluteString.contains("google.com"))
        let newPlayer = Player(name: "New player")
        XCTAssertEqual(RatingEngine.season(ClubState(players: [newPlayer])).ratings[newPlayer.id], SkillRatings())
    }
    func testPeerStrikeRateComparisonAndSmallSampleShrinkage() throws {
        var m = match(overs: 4)
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery(batRuns: 4)) }
        try ScoringEngine.selectBowler(&m, playerID: "b2")
        for _ in 0..<6 { try ScoringEngine.score(&m, delivery: Delivery()) }
        let innings = m.currentInnings!
        let context = RatingEngine.pitchContext(innings, excluding: "a1", formatPar: 1.35)
        XCTAssertEqual(context.strikeRate, 0); XCTAssertEqual(context.par, 1.35)
        let impact = RatingEngine.impact(m).first { $0.id == "a1" }!
        let text = PerformanceNarrative.line(for: impact, match: m, playerName: { $0 })
        XCTAssertTrue(text.contains("SR 400.0")); XCTAssertTrue(text.contains("other batters 0.0"))
    }

    func testCareerRatingsFollowImpactAndKeepStableHistory() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let state = try JSONDecoder().decode(ClubState.self, from: Data(contentsOf: root.appendingPathComponent("backend/tests/fixtures/club.json")))
        let season = RatingEngine.season(state)
        let analysis = season.matches[state.matches[0].id]!
        XCTAssertTrue(analysis.changes.contains { $0.after.career > 50 })
        XCTAssertTrue(analysis.changes.contains { $0.after.career < 50 })
        XCTAssertEqual(analysis.changes.reduce(0) { $0 + $1.after.mvpAwards }, 1)
        XCTAssertEqual(season.ratings, RatingEngine.season(state).ratings)
        for r in season.ratings.values { XCTAssertTrue((0...100).contains(r.career)); XCTAssertTrue((0...100).contains(r.form)) }
        XCTAssertEqual(season.ratings["player-5"]?.career, 50)
    }

}
