import Foundation
#if canImport(GoogleSignIn) && os(iOS)
import GoogleSignIn
import UIKit
#endif

@MainActor
enum GoogleAuth {
    static var isConfigured: Bool {
        guard let client = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String,
              let server = Bundle.main.object(forInfoDictionaryKey: "GIDServerClientID") as? String else { return false }
        return client.hasSuffix(".apps.googleusercontent.com") && server.hasSuffix(".apps.googleusercontent.com")
    }
    static func signIn() async throws -> String {
        #if canImport(GoogleSignIn) && os(iOS)
        guard isConfigured,
              let client = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String,
              let server = Bundle.main.object(forInfoDictionaryKey: "GIDServerClientID") as? String else {
            throw ScoringError("Google Sign-In needs your OAuth client IDs. Follow docs/GOOGLE_LOGIN.md and configure Google.local.xcconfig.")
        }
        GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: client, serverClientID: server)
        guard var controller = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController else {
            throw ScoringError("No active window is available for Google Sign-In.")
        }
        while let presented = controller.presentedViewController { controller = presented }
        let result = try await GIDSignIn.sharedInstance.signIn(withPresenting: controller)
        guard let token = result.user.idToken?.tokenString else { throw ScoringError("Google returned no identity token. Check the server client ID.") }
        return token
        #else
        throw ScoringError("Google Sign-In is available in the iOS app built with its GoogleSignIn package dependency.")
        #endif
    }
    static func handleURL(_ url: URL) {
        #if canImport(GoogleSignIn) && os(iOS)
        _ = GIDSignIn.sharedInstance.handle(url)
        #endif
    }
    static func signOut() {
        #if canImport(GoogleSignIn) && os(iOS)
        GIDSignIn.sharedInstance.signOut()
        #endif
    }
}
