import SwiftUI

struct MembersView: View {
    @EnvironmentObject private var store: AppStore
    @State private var members: [ClubMember] = []
    @State private var email = ""
    @State private var role: AccessRole = .player
    @State private var busy = false
    @State private var removing: ClubMember?
    var body: some View {
        Form {
            Section("Approve a Google account") {
                TextField("Gmail or Workspace email", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.emailAddress)
                Picker("Role", selection: $role) { ForEach([AccessRole.admin, .scorer, .player], id: \.self) { Text($0.title).tag($0) } }
                Button("Add / update member") { run { try await store.saveMember(email: email, role: role); email = ""; members = try await store.members() } }.disabled(busy || email.isEmpty)
                Text("This approves an email address; no invitation email is sent. The member enters your backend URL and signs in with Google to see club matches.").font(.caption).foregroundStyle(.secondary)
            }
            Section("Club access · private to owner") {
                ForEach(members) { member in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(member.email).font(.subheadline).textSelection(.enabled)
                        Text("\(member.role.title) · \(member.disabled ? "Disabled" : member.registered ? "Joined" : "Awaiting first sign-in")").font(.caption).foregroundStyle(.secondary)
                        if member.role != .owner {
                            HStack {
                                Menu("Change role") { ForEach([AccessRole.admin, .scorer, .player], id: \.self) { role in Button(role.title) { run { try await store.saveMember(email: member.email, role: role, disabled: member.disabled); members = try await store.members() } } } }
                                Spacer()
                                Button(member.disabled ? "Enable" : "Disable") { run { try await store.saveMember(email: member.email, role: member.role, disabled: !member.disabled); members = try await store.members() } }
                                Button("Remove", role: .destructive) { removing = member }
                            }.font(.caption).disabled(busy)
                        }
                    }.padding(.vertical, 4)
                }
            }
            Section { Text("Emails and Google account IDs are stored only for membership and authentication. They are never exposed in public score links, scorecards, player exports, or player-role club data. Remove a member to delete their membership and revoke all their sessions.").font(.caption).foregroundStyle(.secondary) }
        }.navigationTitle("Club members").task { run { members = try await store.members() } }
            .confirmationDialog("Remove this member’s email and revoke all their sessions? Match and player records are retained separately.", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) { Button("Remove member", role: .destructive) { if let member = removing { run { try await store.removeMember(member.id); members = try await store.members() }; removing = nil } } }
    }
    private func run(_ action: @escaping @MainActor () async throws -> Void) { busy = true; Task { do { try await action() } catch { store.errorMessage = error.localizedDescription }; busy = false } }
}
