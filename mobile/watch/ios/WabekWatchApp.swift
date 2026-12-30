import SwiftUI
import UserNotifications
import WatchKit

@main
struct WabekWatchApp: App {
  @WKApplicationDelegateAdaptor(AppDelegate.self) private var delegate
  @StateObject private var store = Store.shared

  var body: some Scene {
    WindowGroup {
      RootView()
        .environmentObject(store)
        .environment(\.layoutDirection, store.arabic ? .rightToLeft : .leftToRight)
        .environment(\.locale, Locale(identifier: store.arabic ? "ar" : "en"))
        .tint(Brand.teal)
    }
  }
}

/// The same button the phone app puts on its message notifications (mobile/src/lib/link.ts).
enum ReplyButton {
  static func register(arabic: Bool) {
    let reply = UNTextInputNotificationAction(identifier: "reply", title: Text_.reply.text(arabic: arabic), options: [],
      textInputButtonTitle: Text_.send.text(arabic: arabic), textInputPlaceholder: Text_.reply.text(arabic: arabic))
    UNUserNotificationCenter.current().setNotificationCategories([UNNotificationCategory(identifier: "message", actions: [reply], intentIdentifiers: [])])
  }
}

/// Notifications come from the phone; a tap or a reply on them can arrive here.
final class AppDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
  func applicationDidFinishLaunching() {
    UNUserNotificationCenter.current().delegate = self
    PhoneLink.shared.start()
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    let content = response.notification.request.content
    let data = (content.userInfo["body"] as? [String: Any]) ?? (content.userInfo as? [String: Any]) ?? [:]
    guard let contact = data["contact_id"] as? String else { return }
    let ref = ChatRef(id: nil, contact: contact, number: data["instance_id"] as? String, account: data["channel_account_id"] as? String, name: content.title)
    if response.actionIdentifier == "reply", let input = response as? UNTextInputNotificationResponse {
      do { try await Api.reply(ref, text: input.userText) } catch { await MainActor.run { Store.shared.unsent = Unsent(chat: ref, text: input.userText, problem: Api.problem(error)) } }
    } else if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
      await MainActor.run { Store.shared.path = [ref] }
    }
  }
}
