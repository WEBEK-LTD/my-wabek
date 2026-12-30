#if DEBUG
import Foundation

/// Invented chats for the store pictures (a debug build started with WABEK_DEMO=en|ar).
enum Demo {
  private static func ago(_ minutes: Double) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.string(from: Date().addingTimeInterval(-minutes * 60))
  }

  static func chats(arabic: Bool) -> [Chat] {
    let rows: [(String, String, String?, Double, Int, Bool)] = arabic
      ? [("سارة أحمد", "هل طلبي في الطريق؟", nil, 1, 2, false), ("كريم عادل", "شكرًا لك!", nil, 12, 0, true), ("متجر النور", "", "audio", 34, 1, false), ("منى فتحي", "أريد مقاس أكبر", nil, 58, 0, false)]
      : [("Sarah Miller", "Where is my order?", nil, 1, 2, false), ("Karim Adel", "Thank you!", nil, 12, 0, true), ("Nour Store", "", "audio", 34, 1, false), ("Mona Fathy", "Do you have a larger size?", nil, 58, 0, false)]
    return rows.enumerated().map { Chat(id: "\($0.offset)", name: $0.element.0, preview: $0.element.1, kind: $0.element.2, at: ago($0.element.3), unread: $0.element.4, mine: $0.element.5) }
  }

  static func thread(arabic: Bool) -> [Message] {
    let rows: [(String, Bool, Double)] = arabic
      ? [("مرحبًا، طلبت أمس", false, 6), ("أهلًا سارة! رقم الطلب من فضلك؟", true, 5), ("4821، هل طلبي في الطريق؟", false, 1)]
      : [("Hi, I ordered yesterday", false, 6), ("Hello Sarah! What is the order number?", true, 5), ("4821. Where is my order?", false, 1)]
    return rows.enumerated().map { Message(id: "\($0.offset)", text: $0.element.0, kind: nil, at: ago($0.element.2), mine: $0.element.1, failed: false) }
  }
}
#endif
