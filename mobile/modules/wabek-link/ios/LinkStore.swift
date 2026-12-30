import Foundation
import Security

struct LinkSession: Codable {
  let token: String
  let api: String
  let lang: String
  let problems: [String: String]
}

/// The session for the work done without the app. Readable while the phone is locked (a reply from
/// the watch), unlike the app's own copy; it never leaves this phone in a backup.
enum LinkStore {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.webek.wabek.link",
    kSecAttrAccount as String: "session",
  ]

  static func save(_ json: String) {
    SecItemDelete(query as CFDictionary)
    var item = query
    item[kSecValueData as String] = Data(json.utf8)
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(item as CFDictionary, nil)
  }

  static func clear() {
    SecItemDelete(query as CFDictionary)
  }

  static func json() -> String? {
    var ask = query
    ask[kSecReturnData as String] = true
    var found: CFTypeRef?
    guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  static func session() -> LinkSession? {
    json().flatMap { try? JSONDecoder().decode(LinkSession.self, from: Data($0.utf8)) }
  }
}
