import Foundation
import SwiftUI

@MainActor
final class AppStore: ObservableObject {
    @Published private(set) var state = ClubState()
    @Published private(set) var role: AccessRole = .owner
    @Published private(set) var accountEmail: String?
    @Published private(set) var endpoint = ""
    @Published private(set) var hasPendingChanges = false
    @Published private(set) var isSyncing = false
    @Published private(set) var isDemo = false
    @Published private(set) var lastSynced: Date?
    @Published var errorMessage: String?
    @Published private(set) var syncIssue: String?
    @Published private(set) var hasConflict = false
    private var accessKey = ""
    private var generation = 0
    private let fileURL: URL
    var backendName: String { endpoint.contains("workers.dev") ? "Cloudflare D1" : "Google Sheets" }
    var isConnected: Bool { !endpoint.isEmpty }
    var canManage: Bool { role.canManage }
    var canScore: Bool { role.canScore }
    var syncLabel: String {
        if isDemo { return "Demo · on this device" }
        if !isConnected { return "On this device" }
        if isSyncing { return "Syncing…" }
        if hasConflict { return "Sync conflict · action needed" }
        if hasPendingChanges { return "Saved locally · awaiting sync" }
        if syncIssue != nil { return "Unable to refresh" }
        return "Connected to \(backendName)"
    }
    private struct Cache: Codable {
        var state: ClubState; var pending: Bool; var endpoint: String; var role: AccessRole; var demo: Bool; var email: String?
    }
    init() {
        #if DEBUG
        let testingDemo = ProcessInfo.processInfo.arguments.contains("--uitesting-demo")
        let testingEmpty = ProcessInfo.processInfo.arguments.contains("--uitesting-empty")
        #else
        let testingDemo = false, testingEmpty = false
        #endif
        let isUITesting = testingDemo || testingEmpty
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(isUITesting ? "BoundaryUITests" : "Boundary", isDirectory: true)
        fileURL = directory.appendingPathComponent("club.json")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            if !isUITesting && FileManager.default.fileExists(atPath: fileURL.path) {
                let cache = try JSONDecoder().decode(Cache.self, from: Data(contentsOf: fileURL))
                state = cache.state; hasPendingChanges = cache.pending; endpoint = cache.endpoint; role = cache.role; isDemo = cache.demo; accountEmail = cache.email
            }
        } catch {
            let archive = directory.appendingPathComponent("unreadable-cache-\(Int(Date().timeIntervalSince1970)).json")
            if FileManager.default.fileExists(atPath: fileURL.path) { try? FileManager.default.copyItem(at: fileURL, to: archive) }
            errorMessage = "Could not read local data. A copy of the saved file has been kept for recovery. \(error.localizedDescription)"
        }
        if testingDemo { state = DemoData.make(); isDemo = true }
        if !isUITesting { accessKey = Keychain.read("backendKey") }
    }
    private func persist() throws {
        let data = try JSONEncoder().encode(Cache(state: state, pending: hasPendingChanges, endpoint: endpoint, role: role, demo: isDemo, email: accountEmail))
        try data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    func commit(_ change: (inout ClubState) throws -> Void) {
        let previous = state, oldPending = hasPendingChanges
        do {
            try change(&state); hasPendingChanges = isConnected; try persist(); generation += 1
            Task { await syncNow() }
        } catch { state = previous; hasPendingChanges = oldPending; errorMessage = error.localizedDescription }
    }
    func addPlayer(name: String, phone: String, specialty: String, id: String? = nil) {
        guard canManage else { return }
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { errorMessage = "Enter a player name."; return }
        commit { state in
            if let id, let index = state.players.firstIndex(where: { $0.id == id }) {
                state.players[index].name = name; state.players[index].phone = phone; state.players[index].specialty = specialty
            } else { state.players.append(Player(name: name, phone: phone, specialty: specialty)) }
        }
    }
    func removePersonalDetails(playerID: String) {
        guard canManage else { return }
        commit { state in
            guard let index = state.players.firstIndex(where: { $0.id == playerID }) else { return }
            state.players[index].name = "Former HCC player"; state.players[index].phone = ""; state.players[index].specialty = "Former player"
        }
    }
    func rotateShareLink(matchID: String) {
        guard canManage else { return }
        updateMatch(matchID) { $0.shareToken = UUID().uuidString + UUID().uuidString }
    }
    func saveTeam(_ team: Team) {
        guard canManage else { return }
        commit { state in
            if let index = state.teams.firstIndex(where: { $0.id == team.id }) { state.teams[index] = team }
            else { state.teams.append(team) }
        }
    }
    func addMatch(_ match: CricketMatch) { guard canManage else { return }; commit { $0.matches.insert(match, at: 0) } }
    func updateMatch(_ id: String, _ change: (inout CricketMatch) throws -> Void) {
        guard canScore else { return }
        commit { state in
            guard let index = state.matches.firstIndex(where: { $0.id == id }) else { throw ScoringError("Match not found.") }
            try change(&state.matches[index])
        }
    }
    func match(_ id: String) -> CricketMatch? { state.matches.first { $0.id == id } }
    func loadDemo() {
        guard !isConnected, state.players.isEmpty, state.matches.isEmpty, state.teams.isEmpty else { return }
        commit { $0 = DemoData.make() }; isDemo = true
        do { try persist() } catch { errorMessage = error.localizedDescription }
    }
    func clearLocalData() {
        guard !isConnected else { return }
        commit { $0 = ClubState() }; isDemo = false
        do { try persist() } catch { errorMessage = error.localizedDescription }
    }
    func connect(url: String, key: String, keepLocalIfEmpty: Bool) async throws {
        guard !isSyncing else { throw ScoringError("Please wait for the current sync to finish.") }
        guard !isDemo else { throw ScoringError("Clear the demo data before connecting your club.") }
        let validated = try SheetsAPI.validatedURL(url)
        let api = SheetsAPI(endpoint: validated, key: key.trimmingCharacters(in: .whitespacesAndNewlines))
        let localGeneration = generation
        isSyncing = true; defer { isSyncing = false }
        let response = try await api.call("state")
        guard generation == localGeneration else { throw ScoringError("Local data changed while connecting. Please connect again.") }
        guard let remote = response.state, let role = response.role else { throw ScoringError("The server returned no club data.") }
        let shouldUpload = keepLocalIfEmpty && remote.players.isEmpty && remote.teams.isEmpty && remote.matches.isEmpty && role.canManage
        let old = (state, endpoint, accessKey, self.role, hasPendingChanges)
        let oldEmail = accountEmail
        try Keychain.write(api.key, account: "backendKey")
        endpoint = validated.absoluteString; accessKey = api.key; self.role = role; accountEmail = response.accountEmail
        if shouldUpload { state.revision = remote.revision; hasPendingChanges = true }
        else { state = remote; hasPendingChanges = false }
        do { try persist() } catch {
            (state, endpoint, accessKey, self.role, hasPendingChanges) = old; accountEmail = oldEmail
            try? Keychain.write(old.2, account: "backendKey"); throw error
        }
        hasConflict = false; syncIssue = nil; generation += 1; lastSynced = Date()
    }
    func connectGoogle(url: String, keepLocalIfEmpty: Bool = true) async throws {
        let validated = try SheetsAPI.validatedURL(url)
        guard validated.host?.hasSuffix(".workers.dev") == true else { throw ScoringError("Google Sign-In uses the Cloudflare D1 backend. Enter its /api URL.") }
        guard !isDemo else { throw ScoringError("Clear the sample data before signing in to your club.") }
        let token = try await GoogleAuth.signIn()
        let response = try await SheetsAPI(endpoint: validated, key: "").call("googleSignIn", idToken: token)
        guard let session = response.key else { throw ScoringError("The backend did not create a sign-in session.") }
        try await connect(url: url, key: session, keepLocalIfEmpty: keepLocalIfEmpty)
    }
    func signOutAccount() async {
        guard !isSyncing else { return }
        if accountEmail != nil { _ = try? await api().call("signOut") }
        disconnect()
    }
    func deleteAccount() async throws {
        _ = try await api().call("deleteAccount")
        disconnect()
    }
    func members() async throws -> [ClubMember] { try await api().call("members").members ?? [] }
    func saveMember(email: String, role: AccessRole, disabled: Bool = false) async throws { _ = try await api().call("saveMember", role: role, email: email, disabled: disabled) }
    func removeMember(_ id: String) async throws { _ = try await api().call("removeMember", memberID: id) }
    func disconnect() {
        guard !isSyncing else { return }
        // A fresh local workspace prevents a viewer turning a downloaded club into writable shared data.
        do { try Keychain.write("", account: "backendKey") } catch { errorMessage = error.localizedDescription; return }
        endpoint = ""; accessKey = ""; accountEmail = nil; GoogleAuth.signOut(); role = .owner; state = ClubState(); hasPendingChanges = false
        hasConflict = false; syncIssue = nil; generation += 1
        do { try persist() } catch { errorMessage = error.localizedDescription }
    }
    func syncNow() async {
        guard isConnected, !isSyncing, !hasConflict, let url = URL(string: endpoint) else { return }
        isSyncing = true; defer { isSyncing = false }
        do {
            let api = SheetsAPI(endpoint: url, key: accessKey)
            repeat {
                let snapshot = state, sentGeneration = generation, wasPending = hasPendingChanges
                let response = try await api.call(wasPending ? "save" : "state", state: wasPending ? snapshot : nil)
                if let role = response.role { self.role = role }
                if wasPending {
                    guard let revision = response.revision else { throw ScoringError("Missing sync revision.") }
                    state.revision = revision
                    if sentGeneration == generation { hasPendingChanges = false }
                } else if sentGeneration == generation, let remote = response.state { state = remote }
                try persist(); lastSynced = Date(); syncIssue = nil
            } while hasPendingChanges
        } catch {
            syncIssue = error.localizedDescription
            if let backendError = error as? BackendError, backendError.code == "CONFLICT" { hasConflict = true }
        }
    }
    func reloadServer() async {
        guard !isSyncing, let url = URL(string: endpoint) else { return }
        isSyncing = true; defer { isSyncing = false }
        do {
            let response = try await SheetsAPI(endpoint: url, key: accessKey).call("state")
            guard let remote = response.state, let role = response.role else { throw ScoringError("No club data received.") }
            // Archive the pending copy before replacing it, so corrections can be recovered.
            let backup = fileURL.deletingLastPathComponent().appendingPathComponent("before-reload-\(Int(Date().timeIntervalSince1970)).json")
            try JSONEncoder().encode(state).write(to: backup, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            state = remote; self.role = role; hasPendingChanges = false; hasConflict = false; syncIssue = nil; generation += 1
            try persist(); lastSynced = Date()
        } catch { errorMessage = error.localizedDescription }
    }
    func shareURL(for match: CricketMatch) -> URL? {
        guard isConnected, !isDemo, !hasPendingChanges, lastSynced != nil, !isSyncing else { return nil }
        var parts = URLComponents(string: endpoint); parts?.queryItems = [URLQueryItem(name: "match", value: match.id), URLQueryItem(name: "token", value: match.shareToken)]
        return parts?.url
    }
    func exportURL() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Boundary-backup.json")
        let encoder = JSONEncoder(); encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(state).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]); return url
    }
    func accessKeys() async throws -> [AccessKeyInfo] { try await api().call("keys").keys ?? [] }
    func createKey(label: String, role: AccessRole) async throws -> String {
        guard let key = try await api().call("createKey", label: label, role: role).key else { throw ScoringError("No key returned.") }; return key
    }
    func revokeKey(_ id: String) async throws { _ = try await api().call("revokeKey", keyID: id) }
    private func api() throws -> SheetsAPI { SheetsAPI(endpoint: try SheetsAPI.validatedURL(endpoint), key: accessKey) }
}
