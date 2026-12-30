import ExpoNotifications
import UIKit
import UserNotifications

/// "Reply" on a message notification, on the phone or on the watch it is mirrored to. Sent here and
/// not in JavaScript: iOS wakes a closed app only for a moment and does not wait for it.
final class ReplyHandler: NotificationDelegate {
  static let shared = ReplyHandler()
  static let action = "reply"

  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    guard response.actionIdentifier == Self.action, let input = response as? UNTextInputNotificationResponse else { return false }
    let content = response.notification.request.content
    let data = (content.userInfo["body"] as? [String: Any]) ?? (content.userInfo as? [String: Any]) ?? [:]
    let text = input.userText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return true }

    var task = UIBackgroundTaskIdentifier.invalid
    let end = {
      DispatchQueue.main.async {
        if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
      }
    }
    task = UIApplication.shared.beginBackgroundTask(withName: "reply") { end() }

    guard let session = LinkStore.session(), let request = Self.request(session, data: data, text: text) else {
      Self.notSent(title: content.title, text: text, why: nil, data: data)
      end()
      return true
    }
    URLSession.shared.dataTask(with: request) { body, answer, _ in
      let status = (answer as? HTTPURLResponse)?.statusCode ?? 0
      if status != 200 {
        let code = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["code"] as? String
        Self.notSent(title: content.title, text: text, why: session.problems[code ?? ""] ?? session.problems["failed"], data: data)
      }
      end()
    }.resume()
    return true
  }

  private static func request(_ s: LinkSession, data: [String: Any], text: String) -> URLRequest? {
    guard let url = URL(string: s.api + "/api/mobile/chats") else { return nil }
    var body: [String: Any] = ["text": text]
    for key in ["contact_id", "instance_id", "channel_account_id"] { if let v = data[key] as? String { body[key] = v } }
    var r = URLRequest(url: url, timeoutInterval: 25)
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.setValue("Bearer " + s.token, forHTTPHeaderField: "Authorization")
    r.setValue("mobile/1.0.0", forHTTPHeaderField: "X-WABEK-Client")
    r.httpBody = try? JSONSerialization.data(withJSONObject: body)
    return r
  }

  /// The words are kept: a new notification says why and holds what was typed.
  private static func notSent(title: String, text: String, why: String?, data: [String: Any]) {
    let c = UNMutableNotificationContent()
    c.title = title
    c.subtitle = why ?? "Not sent"
    c.body = text
    c.sound = .default
    c.userInfo = data
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
  }
}
