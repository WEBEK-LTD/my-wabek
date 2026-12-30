import Foundation
import Security
import WatchConnectivity

/// What the phone hands over (modules/wabek-link/ios/WatchLink.swift).
struct Session: Codable, Equatable {
  var token: String
  let api: String
  let lang: String

  private var claims: [String: Any] {
    let parts = token.split(separator: ".")
    guard parts.count == 3 else { return [:] }
    var s = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while s.count % 4 != 0 { s += "=" }
    guard let data = Data(base64Encoded: s) else { return [:] }
    return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
  }
  var issued: Double { (claims["iat"] as? NSNumber)?.doubleValue ?? 0 }
  /// The account and the workspace the token is for.
  var account: String { "\(claims["userId"] as? String ?? "")/\(claims["ws"] as? String ?? "")" }
}

/// The session, kept on the watch so the app also works away from the phone.
enum SessionStore {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.webek.wabek.watch",
    kSecAttrAccount as String: "session",
  ]

  static func load() -> Session? {
    var ask = query
    ask[kSecReturnData as String] = true
    var found: CFTypeRef?
    guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
    return try? JSONDecoder().decode(Session.self, from: data)
  }

  static func save(_ session: Session?) {
    SecItemDelete(query as CFDictionary)
    guard let session, let data = try? JSONEncoder().encode(session) else { return }
    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(item as CFDictionary, nil)
  }
}

final class PhoneLink: NSObject, WCSessionDelegate {
  static let shared = PhoneLink()

  func start() {
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  /// Asks the phone for its session: at the start, and when the one here is refused.
  func ask() {
    guard WCSession.default.activationState == .activated, WCSession.default.isReachable else { return }
    WCSession.default.sendMessage(["ask": "session"], replyHandler: { self.take($0) }, errorHandler: { _ in })
  }

  private func take(_ context: [String: Any]) {
    guard let json = context["session"] as? String else { return }
    let session = try? JSONDecoder().decode(Session.self, from: Data(json.utf8))
    Task { @MainActor in Store.shared.fromPhone(session) }
  }

  func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    if !session.receivedApplicationContext.isEmpty { take(session.receivedApplicationContext) } else { ask() }
  }
  func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) { take(context) }
  func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in if Store.shared.session == nil { self.ask() } }
  }
}
