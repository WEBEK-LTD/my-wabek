import SwiftUI

struct Unsent: Identifiable {
  let id = UUID()
  let chat: ChatRef
  let text: String
  let problem: Text_
}

@MainActor
final class Store: ObservableObject {
  static let shared = Store()

  @Published private(set) var session: Session?
  @Published private(set) var chats: [Chat]?
  @Published private(set) var problem: Text_?
  @Published var path: [ChatRef] = []
  @Published var unsent: Unsent?

  var arabic: Bool { session?.lang == "ar" }
  func t(_ key: Text_) -> String { key.text(arabic: arabic) }

  private init() {
    #if DEBUG
    if ProcessInfo.processInfo.environment["WABEK_DEMO"] != nil {
      let lang = ProcessInfo.processInfo.environment["WABEK_DEMO"] ?? "en"
      session = Session(token: "", api: "", lang: lang)
      chats = Demo.chats(arabic: lang == "ar")
      if ProcessInfo.processInfo.environment["WABEK_OPEN"] != nil, let first = chats?.first { path = [ChatRef(first)] }
      return
    }
    #endif
    session = SessionStore.load()
    ReplyButton.register(arabic: session?.lang == "ar")
  }

  private var refusedToken: String?

  /// The phone sends its session again and again; the one here can be newer (Api.refreshToken).
  func fromPhone(_ next: Session?) {
    guard let next else { return use(nil) }
    if next.token == refusedToken { return }
    if let mine = session, mine.account == next.account, mine.issued > next.issued {
      return use(Session(token: mine.token, api: next.api, lang: next.lang))
    }
    use(next)
  }

  /// nil: signed out on the phone.
  func use(_ next: Session?) {
    guard next != session else { return }
    let other = next?.token != session?.token
    session = next
    SessionStore.save(next)
    ReplyButton.register(arabic: arabic)
    if next == nil { chats = nil; path = [] }
    if next != nil && other { Task { await load() } }
  }

  /// The server no longer takes this token: the phone may have a newer one.
  func refused(_ token: String) {
    guard session?.token == token else { return }
    refusedToken = token
    session = nil
    chats = nil
    SessionStore.save(nil)
    PhoneLink.shared.ask()
  }

  func load() async {
    #if DEBUG
    if session?.api == "" { return }
    #endif
    guard session != nil else { return PhoneLink.shared.ask() }
    await Api.refreshToken()
    do {
      chats = try await Api.chats()
      problem = nil
    } catch {
      problem = Api.problem(error)
    }
  }

  func opened(_ id: String) {
    chats = chats?.map { $0.id == id ? Chat(id: $0.id, name: $0.name, preview: $0.preview, kind: $0.kind, at: $0.at, unread: 0, mine: $0.mine) : $0 }
  }
}
