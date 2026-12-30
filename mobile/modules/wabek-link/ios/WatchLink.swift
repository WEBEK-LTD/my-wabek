import WatchConnectivity

/// Hands the session to the WABEK app on the paired Apple Watch, and takes it back on sign-out.
final class WatchLink: NSObject, WCSessionDelegate {
  static let shared = WatchLink()

  private var context: [String: Any] {
    // The time makes every context a new one; the system skips one that equals the last.
    ["session": LinkStore.json() ?? "", "at": Date().timeIntervalSince1970]
  }

  func start() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func push() {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated,
      WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { return }
    try? WCSession.default.updateApplicationContext(context)
  }

  func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) { push() }
  func sessionWatchStateDidChange(_ session: WCSession) { push() }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  /// Another watch was put on: it needs an activation of its own.
  func sessionDidDeactivate(_ session: WCSession) { WCSession.default.activate() }

  /// The watch asks when it has no session, or the one it has is refused.
  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    replyHandler(context)
  }
}
