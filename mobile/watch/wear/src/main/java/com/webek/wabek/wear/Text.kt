package com.webek.wabek.wear

/** Every text of the watch app, in the language of the phone app. */
enum class Text(private val en: String, private val ar: String) {
  Chats("Chats", "المحادثات"),
  Empty("No open chats", "لا توجد محادثات مفتوحة"),
  OpenPhone("Open WABEK on your phone and sign in.", "افتح WABEK على هاتفك وسجّل الدخول."),
  NoNetwork("No connection", "لا يوجد اتصال"),
  Retry("Try again", "حاول مرة أخرى"),
  Reply("Reply", "رد"),
  Quick("Quick replies", "ردود سريعة"),
  You("You:", "أنت:"),
  Window("Not sent. More than 24 hours since the customer’s last message: send a template from your phone.", "لم تُرسل. مرّ أكثر من 24 ساعة على آخر رسالة من العميل: أرسل قالبًا من الهاتف."),
  Offline("Not sent. The number of this chat is not connected.", "لم تُرسل. رقم هذه المحادثة غير متصل."),
  OptedOut("Not sent. This customer does not receive messages from you.", "لم تُرسل. هذا العميل لا يستقبل رسائل منك."),
  Limit("Not sent. A message limit is reached.", "لم تُرسل. وصلت إلى حد الرسائل."),
  Failed("Something went wrong. Try again.", "حدث خطأ. حاول مرة أخرى."),
  Image("Photo", "صورة"),
  Video("Video", "فيديو"),
  Audio("Voice message", "رسالة صوتية"),
  Document("File", "ملف"),
  Sticker("Sticker", "ملصق"),
  Location("Location", "موقع"),
  Other("Message", "رسالة"),
  Yes("Yes", "نعم"),
  No("No", "لا"),
  Okay("OK 👍", "تمام 👍"),
  Later("I’ll get back to you shortly", "سأرد عليك بعد قليل"),
  Thanks("Thank you!", "شكرًا لك!");

  fun of(arabic: Boolean) = if (arabic) ar else en

  companion object {
    val quickReplies = listOf(Yes, No, Okay, Later, Thanks)
    private val kinds = mapOf("image" to Image, "video" to Video, "audio" to Audio, "document" to Document, "sticker" to Sticker, "location" to Location)
    fun ofKind(kind: String?, arabic: Boolean) = if (kind == null) "" else (kinds[kind] ?: Other).of(arabic)
  }
}
