import Foundation

struct APIResponse: Decodable {
    var ok: Bool
    var error: String?
    var code: String?
    var state: ClubState?
    var role: AccessRole?
    var revision: Int?
    var key: String?
    var keys: [AccessKeyInfo]?
    var members: [ClubMember]?
    var accountEmail: String?
}
struct ClubMember: Decodable, Identifiable {
    var id: String; var email: String; var role: AccessRole; var disabled: Bool; var registered: Bool
}
struct AccessKeyInfo: Decodable, Identifiable {
    var id: String; var label: String; var role: AccessRole; var createdAt: Double
}
struct APIRequest: Encodable {
    var action: String
    var key: String
    var state: ClubState?
    var expectedRevision: Int?
    var label: String?
    var role: AccessRole?
    var keyID: String?
    var idToken: String?
    var email: String?
    var disabled: Bool?
    var memberID: String?
}
struct BackendError: LocalizedError {
    var message: String; var code: String
    var errorDescription: String? { message }
}
struct SheetsAPI {
    let endpoint: URL
    let key: String
    func call(_ action: String, state: ClubState? = nil, label: String? = nil, role: AccessRole? = nil, keyID: String? = nil, idToken: String? = nil, email: String? = nil, disabled: Bool? = nil, memberID: String? = nil) async throws -> APIResponse {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"; request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(APIRequest(action: action, key: key, state: state, expectedRevision: state?.revision, label: label, role: role, keyID: keyID, idToken: idToken, email: email, disabled: disabled, memberID: memberID))
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw ScoringError("The server did not respond. Check the backend deployment.") }
        let result: APIResponse
        do { result = try JSONDecoder().decode(APIResponse.self, from: data) }
        catch { throw ScoringError("The server returned an unexpected response. Check the backend URL and deployment settings.") }
        guard result.ok else { throw BackendError(message: result.error ?? "Request failed.", code: result.code ?? "SERVER") }
        return result
    }
    static func validatedURL(_ input: String) throws -> URL {
        guard let url = URL(string: input.trimmingCharacters(in: .whitespacesAndNewlines)), url.scheme == "https", url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            throw ScoringError("Enter a secure backend URL without query parameters.")
        }
        let appsScript = url.host == "script.google.com" && url.path.hasPrefix("/macros/s/") && url.path.hasSuffix("/exec")
        let cloudflare = (url.host?.hasSuffix(".workers.dev") == true) && url.path == "/api"
        guard appsScript || cloudflare else { throw ScoringError("Use the Google Apps Script /exec URL or your Cloudflare Worker https://name.account.workers.dev/api URL.") }
        return url
    }
}
