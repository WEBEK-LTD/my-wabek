package com.webek.wabek.wear

import java.time.Instant

/** Invented chats for the store pictures; only a debug build shows them (MainActivity). */
object Demo {
  private fun ago(minutes: Long) = Instant.now().minusSeconds(minutes * 60).toString()

  fun chats(ar: Boolean) = if (ar) listOf(
    Chat("0", "سارة أحمد", "هل طلبي في الطريق؟", null, ago(1), 2, false),
    Chat("1", "كريم عادل", "شكرًا لك!", null, ago(12), 0, true),
    Chat("2", "متجر النور", "", "audio", ago(34), 1, false),
  ) else listOf(
    Chat("0", "Sarah Miller", "Where is my order?", null, ago(1), 2, false),
    Chat("1", "Karim Adel", "Thank you!", null, ago(12), 0, true),
    Chat("2", "Nour Store", "", "audio", ago(34), 1, false),
  )

  fun thread(ar: Boolean) = if (ar) listOf(
    Message("0", "مرحبًا، طلبت أمس", null, ago(6), false, false),
    Message("1", "أهلًا سارة! رقم الطلب من فضلك؟", null, ago(5), true, false),
    Message("2", "4821، هل طلبي في الطريق؟", null, ago(1), false, false),
  ) else listOf(
    Message("0", "Hi, I ordered yesterday", null, ago(6), false, false),
    Message("1", "Hello Sarah! What is the order number?", null, ago(5), true, false),
    Message("2", "4821. Where is my order?", null, ago(1), false, false),
  )
}
