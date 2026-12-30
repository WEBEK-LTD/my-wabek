import Foundation

/// Every text of the watch app, in the language of the phone app.
enum Text_: String, CaseIterable {
  case chats, empty, openPhone, noNetwork, retry, reply, send, quick, you, notSent
  case window, offline, optedOut, limit, failed
  case image, video, audio, document, sticker, location, other
  case yes, no, okay, later, thanks

  static let quickReplies: [Text_] = [.yes, .no, .okay, .later, .thanks]

  static func of(kind: String?) -> Text_? {
    guard let kind else { return nil }
    return ["image": .image, "video": .video, "audio": .audio, "document": .document, "sticker": .sticker, "location": .location][kind] ?? .other
  }

  func text(arabic: Bool) -> String {
    let pair: (String, String)
    switch self {
    case .chats: pair = ("Chats", "المحادثات")
    case .empty: pair = ("No open chats", "لا توجد محادثات مفتوحة")
    case .openPhone: pair = ("Open WABEK on your iPhone and sign in.", "افتح WABEK على الآيفون وسجّل الدخول.")
    case .noNetwork: pair = ("No connection", "لا يوجد اتصال")
    case .retry: pair = ("Try again", "حاول مرة أخرى")
    case .reply: pair = ("Reply", "رد")
    case .quick: pair = ("Quick replies", "ردود سريعة")
    case .send: pair = ("Send", "إرسال")
    case .you: pair = ("You:", "أنت:")
    case .notSent: pair = ("Not sent", "لم تُرسل")
    case .window: pair = ("More than 24 hours since the customer’s last message. Send a template from your phone.", "مرّ أكثر من 24 ساعة على آخر رسالة من العميل. أرسل قالبًا من الهاتف.")
    case .offline: pair = ("The number of this chat is not connected.", "رقم هذه المحادثة غير متصل.")
    case .optedOut: pair = ("This customer does not receive messages from you.", "هذا العميل لا يستقبل رسائل منك.")
    case .limit: pair = ("A message limit is reached.", "وصلت إلى حد الرسائل.")
    case .failed: pair = ("Something went wrong. Try again.", "حدث خطأ. حاول مرة أخرى.")
    case .image: pair = ("Photo", "صورة")
    case .video: pair = ("Video", "فيديو")
    case .audio: pair = ("Voice message", "رسالة صوتية")
    case .document: pair = ("File", "ملف")
    case .sticker: pair = ("Sticker", "ملصق")
    case .location: pair = ("Location", "موقع")
    case .other: pair = ("Message", "رسالة")
    case .yes: pair = ("Yes", "نعم")
    case .no: pair = ("No", "لا")
    case .okay: pair = ("OK 👍", "تمام 👍")
    case .later: pair = ("I’ll get back to you shortly", "سأرد عليك بعد قليل")
    case .thanks: pair = ("Thank you!", "شكرًا لك!")
    }
    return arabic ? pair.1 : pair.0
  }
}
