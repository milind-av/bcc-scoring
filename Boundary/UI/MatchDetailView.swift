import SwiftUI

struct MatchDetailView: View {
    @EnvironmentObject private var store: AppStore
    let matchID: String
    @State private var tab = "Score"
    @State private var setup = false
    @State private var extraSheet = false
    @State private var wicketSheet = false
    @State private var undoConfirm = false
    @State private var swapConfirm = false
    @State private var showShareHelp = false
    @State private var matchActions = false
    @State private var rotateLink = false
    var body: some View {
        Group {
            if let match = store.match(matchID) {
                ScrollView {
                    VStack(spacing: 18) {
                        scoreHero(match)
                        Picker("View", selection: $tab) { Text("Score & control").tag("Score"); Text("Scorecard").tag("Scorecard"); Text("Impact").tag("Impact") }.pickerStyle(.segmented)
                        if !match.pitchNumber.isEmpty || match.groundMapsURL != nil {
                            HStack { if !match.pitchNumber.isEmpty { Label("Pitch \(match.pitchNumber)", systemImage: "number").font(.caption.bold()) }; Spacer(); if let url = match.groundMapsURL { Link(destination: url) { Label("Ground directions", systemImage: "map").font(.caption.bold()) } } }.foregroundStyle(Palette.green)
                        }
                        if tab == "Score" {
                            if match.status == .scheduled || match.status == .inningsBreak {
                                if store.canScore { PrimaryButton(title: match.status == .scheduled ? "Start first innings" : "Start the chase", icon: "play.fill") { setup = true } }
                                else { Text("Waiting for a scorer to start the innings.").font(.subheadline).foregroundStyle(Palette.muted) }
                            } else if match.status == .live && store.canScore {
                                scoringControls(match)
                            }
                            if store.canScore && (match.currentInnings?.events.isEmpty == false || match.currentInnings?.retirements.isEmpty == false) {
                                Button { undoConfirm = true } label: {
                                    Label("Undo last ball", systemImage: "arrow.uturn.backward")
                                        .font(.system(size: 24, weight: .bold, design: .rounded))
                                        .frame(maxWidth: .infinity, minHeight: 76)
                                        .contentShape(RoundedRectangle(cornerRadius: 16))
                                        .foregroundStyle(Palette.green)
                                        .background(Palette.green.opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 16))
                                        .overlay { RoundedRectangle(cornerRadius: 16).stroke(Palette.green.opacity(0.3), lineWidth: 1) }
                                }.buttonStyle(.plain)
                            }
                            if let innings = match.currentInnings { recentBalls(innings); livePlayers(innings); OverComparisonView(match: match) }
                            if !match.tossNote.isEmpty { Label(match.tossNote, systemImage: "circle.lefthalf.filled").font(.caption).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8) }
                        } else if tab == "Scorecard" { ScorecardView(match: match) }
                        else { ImpactView(match: match) }
                    }.padding(18)
                }.background(Palette.canvas)
                    .navigationTitle(match.title).navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            if store.canManage { Button { rotateLink = true } label: { Image(systemName: "lock.shield") }.accessibilityLabel("Revoke public score link") }
                            if store.canScore && match.status == .live { Button { matchActions = true } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("Match actions") }
                            if let url = store.shareURL(for: match) { ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.accessibilityLabel("Share live score") }
                            else { Button { showShareHelp = true } label: { Image(systemName: "square.and.arrow.up") } }
                        }
                    }
                    .sheet(isPresented: $setup) { InningsSetupView(matchID: matchID) }
                    .sheet(isPresented: $extraSheet) { DeliveryForm(matchID: matchID, isWicket: false) }
                    .sheet(isPresented: $matchActions) { MatchActionsView(matchID: matchID) }
                    .sheet(isPresented: $wicketSheet) { DeliveryForm(matchID: matchID, isWicket: true) }
                    .confirmationDialog("Undo the last delivery? Batters, bowler, score and match status will be restored.", isPresented: $undoConfirm, titleVisibility: .visible) {
                        Button("Undo delivery", role: .destructive) { store.updateMatch(matchID) { try ScoringEngine.undo(&$0) } }
                    }
                    .confirmationDialog("Swap the batters’ ends? Use this to correct the strike after a run out.", isPresented: $swapConfirm, titleVisibility: .visible) {
                        Button("Swap ends") { store.updateMatch(matchID) { try ScoringEngine.swapStrike(&$0) } }
                    }
                    .confirmationDialog("Revoke the current public score link? A new link will work after sync. Anyone with the old link will lose access to future updates.", isPresented: $rotateLink, titleVisibility: .visible) { Button("Revoke & replace link", role: .destructive) { store.rotateShareLink(matchID: matchID) } }
                    .alert("Share live scores", isPresented: $showShareHelp) { Button("OK", role: .cancel) {} } message: {
                        Text(store.isConnected ? "Wait for this match to sync to the backend. If sync needs attention, open Club settings. Then share its public score link here." : "Connect Cloudflare D1 or Google Sheets in Club settings to get a live score link that anyone can open. Local matches are saved on this device.")
                    }
            } else { ContentUnavailableView("Match unavailable", systemImage: "sportscourt") }
        }
    }
    private func scoreHero(_ match: CricketMatch) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack { Label("\(match.oversLimit)-OVER MATCH", systemImage: "cricket.ball").font(.system(size: 10, weight: .bold)).tracking(1); Spacer(); StatusPill(status: match.status, darkSurface: true) }
            if let innings = match.currentInnings {
                Text(store.state.teamName(innings.battingTeamID)).font(.title3.weight(.semibold))
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text("\(innings.runs)/\(innings.wickets)").font(.system(size: 52, weight: .bold, design: .rounded)).tracking(-2).minimumScaleFactor(0.6).lineLimit(1)
                    Text("\(innings.overs) / \(match.oversLimit) ov").font(.subheadline).foregroundStyle(Palette.onHero.opacity(0.65))
                    Spacer(minLength: 0)
                }
                HStack(spacing: 25) {
                    metric("RUN RATE", value: String(format: "%.2f", innings.runRate))
                    if let target = match.target { metric("TARGET", value: "\(target)") }
                    if let rate = match.requiredRate { metric("REQ. RATE", value: String(format: "%.2f", rate)) }
                }
                if match.status == .completed { Text(match.result(teamName: store.state.teamName)).font(.headline).foregroundStyle(Palette.lime) }
                else if let needed = match.runsRequired { Text("\(store.state.teamName(innings.battingTeamID)) need \(needed) runs from \(match.ballsRemaining) balls").font(.subheadline.weight(.medium)).foregroundStyle(Palette.lime) }
                else if match.status == .inningsBreak { Text("Innings break · Target \(innings.runs + 1)").font(.headline).foregroundStyle(Palette.lime) }
                if let keeper = innings.keeperID { Text("KEEPER · \(store.state.playerName(keeper))").font(.caption).foregroundStyle(Palette.onHero.opacity(0.65)) }
                if innings.freeHit && match.status == .live { Label("FREE HIT", systemImage: "bolt.fill").font(.caption.bold()).foregroundStyle(Palette.lime) }
            } else {
                Text("\(store.state.teamName(match.teamAID))\nvs \(store.state.teamName(match.teamBID))").font(.system(size: 29, weight: .bold, design: .rounded))
                Label(match.venue.isEmpty ? "Club cricket" : match.venue, systemImage: "mappin.and.ellipse").font(.caption).foregroundStyle(Palette.onHero.opacity(0.7))
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(24).foregroundStyle(Palette.onHero)
            .background { ZStack(alignment: .topTrailing) { Palette.deep; Circle().stroke(.white.opacity(0.04), lineWidth: 32).frame(width: 230, height: 230).offset(x: 90, y: -90) } }.clipShape(RoundedRectangle(cornerRadius: 26))
    }
    private func metric(_ title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 5) { Text(title).font(.system(size: 9, weight: .bold)).tracking(1).foregroundStyle(Palette.onHero.opacity(0.6)); Text(value).font(.system(size: 20, weight: .semibold, design: .rounded)) }
    }
    private func livePlayers(_ innings: Innings) -> some View {
        VStack(spacing: 14) {
            HStack { Eyebrow(text: "At the crease"); Spacer(); Text("R     B").font(.caption.bold()).foregroundStyle(Palette.muted) }
            batterRow(innings.strikerID, innings: innings, onStrike: true)
            batterRow(innings.nonStrikerID, innings: innings, onStrike: false)
            Divider()
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Eyebrow(text: "Bowling")
                    Text(store.state.playerName(innings.bowlerID)).font(.subheadline.bold()).foregroundStyle(Palette.ink)
                }
                Spacer()
                if let id = innings.bowlerID { let figures = innings.bowling(id); Text("\(figures.wickets)–\(figures.runs)").font(.headline.monospacedDigit()); Text("(\(figures.overs))").font(.caption).foregroundStyle(Palette.muted) }
            }
        }.card()
    }
    private func batterRow(_ id: String?, innings: Innings, onStrike: Bool) -> some View {
        let figures = innings.batting(id ?? "")
        return HStack {
            HStack(spacing: 6) { Text(store.state.playerName(id)).font(.subheadline.weight(onStrike ? .bold : .regular)); if onStrike { Image(systemName: "arrowtriangle.left.fill").font(.system(size: 8)).foregroundStyle(Palette.green) } }.foregroundStyle(Palette.ink)
            Spacer(); Text("\(figures.runs)").font(.headline.monospacedDigit()).frame(width: 35, alignment: .trailing); Text("\(figures.balls)").font(.subheadline.monospacedDigit()).foregroundStyle(Palette.muted).frame(width: 28, alignment: .trailing)
        }
    }
    private func recentBalls(_ innings: Innings) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Eyebrow(text: "Recent deliveries")
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { ForEach(innings.events.suffix(12)) { BallChip(delivery: $0.delivery) } } }
            if innings.events.isEmpty { Text("Ready for the first ball").font(.caption).foregroundStyle(Palette.muted) }
        }.frame(maxWidth: .infinity, alignment: .leading).card()
    }
    @ViewBuilder private func scoringControls(_ match: CricketMatch) -> some View {
        if let innings = match.currentInnings {
            if innings.strikerID == nil || innings.nonStrikerID == nil || innings.bowlerID == nil {
                NextPlayerView(matchID: matchID)
            } else {
                VStack(alignment: .leading, spacing: 14) {
                    HStack { Eyebrow(text: "Score this ball"); Spacer(); Button { matchActions = true } label: { Image(systemName: "ellipsis.circle").font(.title3) }.accessibilityLabel("Retire batter or change keeper"); Button { swapConfirm = true } label: { Label("Swap", systemImage: "arrow.left.arrow.right").font(.caption.bold()) } }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 4), spacing: 10) {
                        ForEach([0, 1, 2, 3, 4, 6], id: \.self) { runs in
                            Button { store.updateMatch(matchID) { try ScoringEngine.score(&$0, delivery: Delivery(batRuns: runs)) } } label: {
                                Text(runs == 0 ? "•" : "\(runs)").font(.system(size: 28, weight: .bold, design: .rounded)).frame(maxWidth: .infinity, minHeight: 64)
                                    .foregroundStyle(runs >= 4 ? Palette.deep : Palette.ink).background(runs >= 4 ? Palette.lime : Palette.surface).clipShape(RoundedRectangle(cornerRadius: 16))
                            }.buttonStyle(.plain).accessibilityLabel(runs == 0 ? "Dot ball" : "\(runs) runs")
                        }
                        Button { extraSheet = true } label: { Text("More /\nFielding").multilineTextAlignment(.center).font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 64).background(Palette.surface).clipShape(RoundedRectangle(cornerRadius: 16)) }.buttonStyle(.plain).foregroundStyle(Palette.green)
                        Button { wicketSheet = true } label: { Text("Wicket").font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 64).background(Palette.dangerSurface).clipShape(RoundedRectangle(cornerRadius: 16)) }.buttonStyle(.plain).foregroundStyle(Palette.danger)
                    }
                    Text("Every delivery saves on this device immediately.").font(.caption).foregroundStyle(Palette.muted)
                }
            }
        }
    }
}
