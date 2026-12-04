import Foundation
public enum DemoData {
    public static func make() -> ClubState {
        let names = ["Arjun Patel", "Rohan Shah", "Vikram Singh", "Dev Mehta", "Kabir Rao", "Aditya Nair", "Ishaan Kapoor", "Aarav Joshi", "Neel Desai", "Rahul Kumar", "Samir Ali", "Alex Morgan", "Ben Carter", "Chris Wilson", "Daniel Lee", "Ethan Brooks", "Finn Taylor", "George Hall", "Harry Clark", "Jack Evans", "Liam Scott", "Noah Reed"]
        let players = names.enumerated().map { Player(id: "demo-player-\($0.offset)", name: $0.element, specialty: $0.offset % 3 == 0 ? "Batter" : ($0.offset % 3 == 1 ? "Bowler" : "All-rounder")) }
        let a = Team(id: "demo-team-a", name: "Houston Hurricanes", shortName: "HHC", color: "167D62", playerIDs: players.prefix(11).map(\.id))
        let b = Team(id: "demo-team-b", name: "Austin Strikers", shortName: "AST", color: "D98C35", playerIDs: players.suffix(11).map(\.id))
        var match = CricketMatch(title: "Sunday club cricket", venue: "Memorial Park, Houston", oversLimit: 20, teamA: a, teamB: b, battingFirstTeamID: a.id, tossNote: "Hurricanes won the toss and chose to bat")
        try? ScoringEngine.beginInnings(&match, striker: players[0].id, nonStriker: players[1].id, bowler: players[11].id)
        for runs in [0, 1, 4, 0, 2, 1] { try? ScoringEngine.score(&match, delivery: Delivery(batRuns: runs)) }
        try? ScoringEngine.selectBowler(&match, playerID: players[12].id)
        for runs in [6, 1, 0, 4] { try? ScoringEngine.score(&match, delivery: Delivery(batRuns: runs)) }
        return ClubState(players: players, teams: [a, b], matches: [match])
    }
}
