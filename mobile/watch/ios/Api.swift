import Foundation

struct Chat: Codable, Identifiable, Hashable {
  let id: String
  let name: String
  let preview: String
  let kind: String?
  let at: String?
  let unread: Int
  let mine: Bool
}

struct Message: Codable, Identifiable, Hashable {
  let id: String
  let text: String
  let kind: String?
  let at: String?
  let mine: Bool
  let failed: Bool
}

/// A chat by its id (from the list) or by its contact and number (from a notification).
struct ChatRef: Hashable {
  let id: String?
  let contact: String?
  let number: String?
  let account: String?
  let name: String

  init(id: String?, contact: String?, number: String?, account: String?, name: String) {
    self.id = id; self.contact = contact; self.number = number; self.account = account; self.name = name
  }
  init(_ chat: Chat) { self.init(id: chat.id, contact: nil, number: nil, account: nil, name: chat.name) }

  var fields: [String: String] {
    if let id { return ["id": id] }
    return ["contact_id": contact, "instance_id": number, "channel_account_id": account].compactMapValues { $0 }
  }
}

enum ApiError: Error {
  case signedOut
  case network
  case refused(String)
}

/// The three calls of pages/api/mobile/chats.ts.
enum Api {
  private struct Chats: Codable { let chats: [Chat] }
  struct Thread: Codable { let id: String; let messages: [Message] }
  private struct Refusal: Codable { let code: String? }
  private struct Fresh: Codable { let token: String? }

  static func chats() async throws -> [Chat] {
    let r: Chats = try await call("GET", "/api/mobile/chats")
    return r.chats
  }

  static func thread(_ ref: ChatRef) async throws -> Thread {
    try await call("GET", "/api/mobile/chats", query: ref.fields)
  }

  static func reply(_ ref: ChatRef, text: String) async throws {
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty else { return }
    _ = try await send("POST", "/api/mobile/chats", body: ref.fields.merging(["text": words]) { $1 })
  }

  /// A token lasts seven days; one in use is replaced once a day, as the phone does.
  static func refreshToken() async {
    guard let session = await Store.shared.session, session.issued > 0, Date().timeIntervalSince1970 - session.issued > 86400 else { return }
    guard let r: Fresh = try? await call("POST", "/api/mobile/session"), let token = r.token else { return }
    await MainActor.run {
      guard Store.shared.session?.token == session.token else { return }
      var next = session
      next.token = token
      Store.shared.use(next)
    }
  }

  static func problem(_ error: Error) -> Text_ {
    switch error {
    case ApiError.signedOut: return .openPhone
    case ApiError.refused(let code):
      switch code {
      case "outside_window": return .window
      case "number_offline", "number_removed": return .offline
      case "opted_out": return .optedOut
      case "limit": return .limit
      default: return .failed
      }
    default: return .noNetwork
    }
  }

  private static func call<T: Decodable>(_ method: String, _ path: String, query: [String: String] = [:]) async throws -> T {
    let data = try await send(method, path, query: query)
    guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw ApiError.network }
    return value
  }

  private static func send(_ method: String, _ path: String, query: [String: String] = [:], body: [String: String]? = nil) async throws -> Data {
    guard let session = await Store.shared.session else { throw ApiError.signedOut }
    guard var url = URLComponents(string: session.api + path) else { throw ApiError.network }
    if !query.isEmpty { url.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
    guard let address = url.url else { throw ApiError.network }
    var r = URLRequest(url: address, timeoutInterval: 25)
    r.httpMethod = method
    r.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization")
    r.setValue("watch/1.0.0", forHTTPHeaderField: "X-WABEK-Client")
    if let body {
      r.setValue("application/json", forHTTPHeaderField: "Content-Type")
      r.httpBody = try? JSONEncoder().encode(body)
    }
    let answer: (Data, URLResponse)
    do { answer = try await URLSession.shared.data(for: r) } catch { throw ApiError.network }
    let status = (answer.1 as? HTTPURLResponse)?.statusCode ?? 0
    if status == 401 {
      await MainActor.run { Store.shared.refused(session.token) }
      throw ApiError.signedOut
    }
    if status != 200 { throw ApiError.refused((try? JSONDecoder().decode(Refusal.self, from: answer.0))?.code ?? "failed") }
    return answer.0
  }
}
