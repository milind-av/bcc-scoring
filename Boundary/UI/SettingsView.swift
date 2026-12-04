import SwiftUI
#if canImport(GoogleSignInSwift) && os(iOS)
import GoogleSignInSwift
#endif

struct SettingsView: View {
    @EnvironmentObject private var store: AppStore
    @State private var endpoint = (Bundle.main.object(forInfoDictionaryKey: "HCCBackendURL") as? String) ?? ""
    @State private var key = ""
    @State private var keepLocal = true
    @State private var connecting = false
    @State private var confirmDisconnect = false
    @State private var confirmClear = false
    @State private var confirmReload = false
    @State private var confirmDeleteAccount = false
    @State private var export: ExportFile?
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 14) {
                        Image("HCCMark").resizable().scaledToFit().frame(width: 52, height: 52).background(Palette.deep).clipShape(RoundedRectangle(cornerRadius: 14))
                        VStack(alignment: .leading, spacing: 4) { Text("HCC Scoring APP").font(.title3.bold()); Text("Your club. Every ball.").font(.subheadline).foregroundStyle(.secondary) }
                    }.padding(.vertical, 8)
                    if let email = store.accountEmail { LabeledContent("Signed in", value: email) }
                    LabeledContent("Access", value: store.isConnected ? store.role.title : "Local owner")
                    LabeledContent("Storage", value: store.syncLabel)
                    if let date = store.lastSynced { LabeledContent("Last sync", value: date.formatted(date: .omitted, time: .standard)) }
                }
                if store.isConnected {
                    Section(store.backendName) {
                        Text(store.endpoint).font(.caption).textSelection(.enabled)
                        Button { Task { await store.syncNow() } } label: { Label(store.isSyncing ? "Syncing…" : "Sync now", systemImage: "arrow.triangle.2.circlepath") }.disabled(store.isSyncing || store.hasConflict)
                        if let issue = store.syncIssue { Text(issue).font(.caption).foregroundStyle(.orange) }
                        if store.hasConflict {
                            Text("Another device saved first. Export your local copy, then reload the server’s score and re-enter any missing deliveries. Your local copy is also archived before reload.").font(.caption)
                            Button("Reload server copy", role: .destructive) { confirmReload = true }.disabled(store.isSyncing)
                        }
                        if store.role == .owner {
                            NavigationLink("Manage access keys") { AccessKeysView() }
                            if store.backendName == "Cloudflare D1" { NavigationLink("Club members & Google access") { MembersView() } }
                        }
                        if store.accountEmail != nil { Button("Delete my Google member account", role: .destructive) { confirmDeleteAccount = true }.disabled(store.isSyncing) }
                        Button(store.accountEmail == nil ? "Disconnect this device" : "Sign out of Google", role: .destructive) { confirmDisconnect = true }.disabled(store.isSyncing)
                    }
                } else {
                    Section("Connect your club") {
                        Text("Connect a free Cloudflare D1 database or Google Sheets using the included backend. The owner configures it once. No login is needed in the app.").font(.footnote).foregroundStyle(.secondary)
                        TextField("Backend URL (/api or /exec)", text: $endpoint).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        #if canImport(GoogleSignInSwift) && os(iOS)
                        GoogleSignInButton { signInGoogle() }.disabled(connecting || endpoint.isEmpty || store.isDemo)
                        #else
                        Button("Sign in with Google") { signInGoogle() }.disabled(connecting || endpoint.isEmpty || store.isDemo)
                        #endif
                        Text("Approved Google members see all club matches after signing in. The owner manages membership by email. Access keys also work without Google.").font(.caption).foregroundStyle(.secondary)
                        SecureField("Owner, admin, scorer or player key", text: $key).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Toggle("Upload local data if backend is empty", isOn: $keepLocal)
                        Text("An existing club’s data replaces this device’s workspace. Export local matches first if you want to keep them. Only owners/admins can upload to an empty backend.").font(.caption).foregroundStyle(.secondary)
                        Button(connecting ? "Connecting…" : "Connect backend") {
                            connecting = true
                            Task {
                                do { try await store.connect(url: endpoint, key: key, keepLocalIfEmpty: keepLocal); key = ""; await store.syncNow() }
                                catch { store.errorMessage = error.localizedDescription }
                                connecting = false
                            }
                        }.disabled(connecting || endpoint.isEmpty || key.isEmpty || store.isDemo)
                        if store.isDemo { Text("Clear the sample data below before connecting a real club.").font(.caption).foregroundStyle(.orange) }
                    }
                }
                if store.role.canManage {
                    Section("Data") {
                        Button { do { export = ExportFile(url: try store.exportURL()) } catch { store.errorMessage = error.localizedDescription } } label: { Label("Export club backup", systemImage: "square.and.arrow.up") }
                        Text("Backups include player phone numbers. Share them only with trusted club admins.").font(.caption).foregroundStyle(.secondary)
                        if !store.isConnected { Button(store.isDemo ? "Clear sample data" : "Clear local workspace", role: .destructive) { confirmClear = true } }
                    }
                }
                Section("Roles") {
                    roleRow("Owner", detail: "Manage the club and issue or revoke keys.")
                    roleRow("Admin", detail: "Add players, organise teams, create and score matches.")
                    roleRow("Scorer", detail: "Score existing matches. No private phone access.")
                    roleRow("Player", detail: "View scores, squads and ratings. No editing.")
                    Text("Spectators open a match’s shared link without an access key or app installation.").font(.footnote).foregroundStyle(.secondary)
                }
                Section("Scoring scope") {
                    Text("Limited-overs cricket · 6-ball overs · 2 innings. Includes free hits, run outs, retired hurt, fielding credits and match ratings. No commentary feed, DLS, super overs, declarations, or penalty-run awards in this version.").font(.footnote).foregroundStyle(.secondary)
                }
            }.navigationTitle("Club")
                .confirmationDialog("Disconnect and clear this device’s cached club? Server data stays in the backend. Export any unsynced data first.", isPresented: $confirmDisconnect, titleVisibility: .visible) { Button("Sign out & clear cache", role: .destructive) { Task { await store.signOutAccount() } } }
                .confirmationDialog("Permanently clear players, teams and matches saved on this device?", isPresented: $confirmClear, titleVisibility: .visible) { Button("Clear local data", role: .destructive) { store.clearLocalData() } }
                .confirmationDialog("Delete your Google membership and revoke its sessions? Historical player records are managed separately by club admins. Export pending local changes first.", isPresented: $confirmDeleteAccount, titleVisibility: .visible) { Button("Delete account", role: .destructive) { Task { do { try await store.deleteAccount() } catch { store.errorMessage = error.localizedDescription } } } }
                .confirmationDialog("Replace the pending local score with the server’s version? A local archive will be saved first.", isPresented: $confirmReload, titleVisibility: .visible) { Button("Reload server copy", role: .destructive) { Task { await store.reloadServer() } } }
                .sheet(item: $export) { file in NavigationStack { VStack(spacing: 20) { Image(systemName: "doc.zipper").font(.largeTitle).foregroundStyle(Palette.green); Text("Club backup ready").font(.title2.bold()); Text("Contains private player contact information.").font(.caption).foregroundStyle(.secondary); ShareLink(item: file.url) { Label("Save or share backup", systemImage: "square.and.arrow.up") }.buttonStyle(.borderedProminent) }.padding().navigationTitle("Export").navigationBarTitleDisplayMode(.inline).toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { export = nil } } } } }
        }
    }
    private func signInGoogle() {
        connecting = true
        Task { do { try await store.connectGoogle(url: endpoint, keepLocalIfEmpty: keepLocal); await store.syncNow() } catch { store.errorMessage = error.localizedDescription }; connecting = false }
    }
    private func roleRow(_ title: String, detail: String) -> some View { VStack(alignment: .leading, spacing: 4) { Text(title).font(.subheadline.bold()); Text(detail).font(.caption).foregroundStyle(.secondary) } }
    private struct ExportFile: Identifiable { var id: String { url.path }; var url: URL }
}
struct AccessKeysView: View {
    @EnvironmentObject private var store: AppStore
    @State private var keys: [AccessKeyInfo] = []
    @State private var label = ""
    @State private var role: AccessRole = .scorer
    @State private var createdKey = ""
    @State private var busy = false
    @State private var revoke: AccessKeyInfo?
    var body: some View {
        Form {
            Section("Issue a key") {
                TextField("Label, e.g. Saturday scorer", text: $label)
                Picker("Access", selection: $role) { ForEach([AccessRole.admin, .scorer, .player], id: \.self) { Text($0.title).tag($0) } }
                Button("Create access key") { run {
                    createdKey = try await store.createKey(label: label, role: role); label = ""; keys = try await store.accessKeys()
                } }.disabled(label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
            }
            if !createdKey.isEmpty {
                Section("New key · copy it now") {
                    Text(createdKey).font(.caption.monospaced()).textSelection(.enabled)
                    ShareLink(item: "HCC Scoring APP\nServer: \(store.endpoint)\nAccess key: \(createdKey)") { Label("Share connection details", systemImage: "square.and.arrow.up") }
                    Text("This key is only shown once. Anyone holding it has its assigned permissions.").font(.caption).foregroundStyle(.secondary)
                    Button("I’ve saved it") { createdKey = "" }
                }
            }
            Section("Active keys") {
                ForEach(keys) { key in HStack { VStack(alignment: .leading, spacing: 4) { Text(key.label); Text(key.role.title).font(.caption).foregroundStyle(.secondary) }; Spacer(); Button("Revoke", role: .destructive) { revoke = key }.font(.caption).disabled(busy) } }
            }
        }.navigationTitle("Access keys").task { run { keys = try await store.accessKeys() } }
            .confirmationDialog("Revoke this key? Devices using it will lose server access.", isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } }), titleVisibility: .visible) { Button("Revoke key", role: .destructive) { if let target = revoke { run { try await store.revokeKey(target.id); keys = try await store.accessKeys() }; revoke = nil } } }
    }
    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        busy = true
        Task { do { try await action() } catch { store.errorMessage = error.localizedDescription }; busy = false }
    }
}
