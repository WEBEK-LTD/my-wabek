import SwiftUI
import WatchKit

enum Brand {
  static let teal = Color(red: 0.07, green: 0.71, blue: 0.745)
  static let green = Color(red: 0.545, green: 0.878, blue: 0.478)
  static let deep = Color(red: 0.055, green: 0.27, blue: 0.29)
  static let card = Color.white.opacity(0.11)
}

private let isoFraction: ISO8601DateFormatter = {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return f
}()

/// "14:05" today, "3 Dec" before.
func when(_ at: String?, arabic: Bool) -> String {
  // The database writes microseconds; the formatter reads milliseconds.
  guard let at = at?.replacingOccurrences(of: #"\.(\d{3})\d*"#, with: ".$1", options: .regularExpression),
    let date = isoFraction.date(from: at) ?? ISO8601DateFormatter().date(from: at) else { return "" }
  let f = DateFormatter()
  f.locale = Locale(identifier: arabic ? "ar@numbers=latn" : "en_GB")
  f.setLocalizedDateFormatFromTemplate(Calendar.current.isDateInToday(date) ? "Hmm" : "dMMM")
  return f.string(from: date)
}

extension View {
  /// The language of the app may differ from the watch's. The bar with the clock and the way back stays the watch's own.
  func reading(_ arabic: Bool) -> some View { environment(\.layoutDirection, arabic ? .rightToLeft : .leftToRight) }
}

struct RootView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.scenePhase) private var phase

  var body: some View {
    NavigationStack(path: $store.path) {
      ChatsView().navigationDestination(for: ChatRef.self) { ThreadView(ref: $0) }
    }
    .task(id: phase) {
      while phase == .active && !Task.isCancelled {
        await store.load()
        try? await Task.sleep(for: .seconds(30))
      }
    }
    .alert(store.t(.notSent), isPresented: Binding(get: { store.unsent != nil }, set: { if !$0 { store.unsent = nil } }), presenting: store.unsent) { _ in
      Button("OK") {}
    } message: { Text("\(store.t($0.problem))\n\n\($0.text)") }
  }
}

struct ChatsView: View {
  @EnvironmentObject private var store: Store

  var body: some View {
    Group {
      if store.session == nil {
        Notice(icon: "iphone", text: store.t(.openPhone)) { PhoneLink.shared.ask() }
      } else if let chats = store.chats {
        List {
          if let problem = store.problem { Text(store.t(problem)).font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear) }
          if chats.isEmpty { Text(store.t(.empty)).foregroundStyle(.secondary).listRowBackground(Color.clear) }
          ForEach(chats) { chat in NavigationLink(value: ChatRef(chat)) { ChatRow(chat: chat) } }
        }
        .refreshable { await store.load() }
      } else if let problem = store.problem {
        Notice(icon: "wifi.slash", text: store.t(problem)) { Task { await store.load() } }
      } else {
        ProgressView()
      }
    }
    .reading(store.arabic)
    .navigationTitle(store.t(.chats))
  }
}

struct Notice: View {
  @EnvironmentObject private var store: Store
  let icon: String
  let text: String
  let again: () -> Void

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        Image(systemName: icon).font(.title2).foregroundStyle(Brand.green)
        Text(text).font(.footnote).multilineTextAlignment(.center)
        Button(store.t(.retry), action: again)
      }
      .padding(.top, 8)
    }
  }
}

struct ChatRow: View {
  @EnvironmentObject private var store: Store
  let chat: Chat

  private var preview: String {
    let words = chat.preview.isEmpty ? (Text_.of(kind: chat.kind).map(store.t) ?? "") : chat.preview
    return chat.mine ? "\(store.t(.you)) \(words)" : words
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(alignment: .firstTextBaseline) {
        Text(chat.name).font(.headline).lineLimit(1)
        Spacer(minLength: 4)
        Text(when(chat.at, arabic: store.arabic)).font(.caption2).foregroundStyle(chat.unread > 0 ? Brand.green : .secondary)
      }
      HStack(alignment: .top) {
        Text(preview).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        Spacer(minLength: 4)
        if chat.unread > 0 {
          Text("\(chat.unread)").font(.caption2.bold()).foregroundStyle(.black)
            .padding(.horizontal, 6).padding(.vertical, 1).background(Brand.green, in: Capsule())
        }
      }
    }
    .padding(.vertical, 4)
  }
}

struct ThreadView: View {
  @EnvironmentObject private var store: Store
  let ref: ChatRef
  @State private var messages: [Message]?
  @State private var problem: Text_?
  @State private var sending: String?

  var body: some View {
    ScrollViewReader { scroll in
      ScrollView {
        VStack(alignment: .leading, spacing: 6) {
          if let messages {
            ForEach(messages) { Bubble(message: $0) }
          } else if problem == nil {
            ProgressView().frame(maxWidth: .infinity)
          }
          if let sending { Bubble(message: Message(id: "sending", text: sending, kind: nil, at: nil, mine: true, failed: false)).opacity(0.6) }
          if let problem {
            Text(store.t(problem)).font(.footnote).foregroundStyle(.orange).frame(maxWidth: .infinity, alignment: .leading)
            if messages == nil { Button(store.t(.retry)) { Task { await load() } } }
          }
          if messages != nil {
            TextFieldLink(prompt: Text(store.t(.reply))) {
              Label(store.t(.reply), systemImage: "arrowshape.turn.up.left.fill").frame(maxWidth: .infinity)
            } onSubmit: { send($0) }
              .buttonStyle(.borderedProminent).tint(Brand.teal).disabled(sending != nil).padding(.top, 6).frame(maxWidth: .infinity).id("reply")
            Text(store.t(.quick)).font(.caption2).foregroundStyle(.secondary).padding(.top, 4).padding(.horizontal, 10)
            ForEach(Text_.quickReplies, id: \.self) { q in
              Button { send(store.t(q)) } label: { Text(store.t(q)).frame(maxWidth: .infinity) }.disabled(sending != nil).frame(maxWidth: .infinity)
            }
          }
        }
      }
      .onChange(of: messages?.last?.id) { withAnimation { scroll.scrollTo("reply", anchor: .bottom) } }
    }
    .reading(store.arabic)
    .navigationTitle(ref.name)
    .task {
      while !Task.isCancelled {
        await load()
        try? await Task.sleep(for: .seconds(10))
      }
    }
  }

  private func load() async {
    #if DEBUG
    if store.session?.api == "" { messages = Demo.thread(arabic: store.arabic); return }
    #endif
    do {
      let thread = try await Api.thread(ref)
      messages = thread.messages
      store.opened(thread.id)
      if sending == nil { problem = nil }
    } catch {
      if messages == nil { problem = Api.problem(error) }
    }
  }

  private func send(_ text: String) {
    guard sending == nil, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    sending = text
    problem = nil
    Task {
      do {
        try await Api.reply(ref, text: text)
        WKInterfaceDevice.current().play(.success)
        await load()
      } catch {
        WKInterfaceDevice.current().play(.failure)
        problem = Api.problem(error)
        store.unsent = Unsent(chat: ref, text: text, problem: Api.problem(error))
      }
      sending = nil
    }
  }
}

struct Bubble: View {
  @EnvironmentObject private var store: Store
  let message: Message

  var body: some View {
    let words = message.text.isEmpty ? (Text_.of(kind: message.kind).map(store.t) ?? "") : message.text
    HStack {
      if message.mine { Spacer(minLength: 16) }
      VStack(alignment: .trailing, spacing: 1) {
        Text(words).font(.footnote).italic(message.text.isEmpty)
        HStack(spacing: 3) {
          if message.failed { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
          Text(when(message.at, arabic: store.arabic))
        }
        .font(.system(size: 10)).foregroundStyle(.white.opacity(0.65))
      }
      .padding(.horizontal, 9).padding(.vertical, 6)
      .background(message.mine ? Brand.deep : Brand.card, in: RoundedRectangle(cornerRadius: 13))
      if !message.mine { Spacer(minLength: 16) }
    }
  }
}
