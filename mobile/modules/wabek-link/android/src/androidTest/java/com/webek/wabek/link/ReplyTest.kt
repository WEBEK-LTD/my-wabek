package com.webek.wabek.link

import android.app.NotificationManager
import android.content.Intent
import android.os.Bundle
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.TextInputNotificationAction
import expo.modules.notifications.service.NotificationsService
import java.util.Date
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ReplyTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val server = MockWebServer()

  @Before fun before() {
    server.start()
    LinkStore.save(context, JSONObject().put("token", "T1").put("api", "http://${server.hostName}:${server.port}").put("lang", "en")
      .put("problems", JSONObject().put("outside_window", "Too late").put("failed", "Failed")).toString())
    InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand("pm grant ${context.packageName} android.permission.POST_NOTIFICATIONS").close()
    NotificationManagerCompat.from(context).createNotificationChannel(NotificationChannelCompat.Builder("messages", 3).setName("Messages").build())
  }

  @After fun after() {
    server.shutdown()
    LinkStore.clear(context)
    NotificationManagerCompat.from(context).cancelAll()
  }

  /** What the system sends when somebody answers a message notification. */
  private fun reply(text: String) {
    val content = NotificationContent.Builder().setTitle("Sara").setText("Hello?")
      .setBody(JSONObject().put("contact_id", "C1").put("instance_id", "N1").put("type", "message")).build()
    val action = TextInputNotificationAction("reply", "Reply", false, "Message")
    val intent = Intent(NotificationsService.NOTIFICATION_EVENT_ACTION)
      .putExtra(NotificationsService.EVENT_TYPE_KEY, "receiveResponse")
      .putExtra(NotificationsService.NOTIFICATION_KEY, Notification(NotificationRequest("n1", content, null), Date()))
      .putExtra(NotificationsService.NOTIFICATION_ACTION_KEY, action as android.os.Parcelable)
    RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder("userTextResponse").build()), intent, Bundle().apply { putString("userTextResponse", text) })
    WabekNotificationsService().handleIntent(context, intent)
  }

  private fun shown() = context.getSystemService(NotificationManager::class.java).activeNotifications.filter { it.tag == "wabek-reply" }

  @Test fun theSystemUsesThisReceiver() {
    val found = NotificationsService.findDesignatedBroadcastReceiver(context, Intent(NotificationsService.NOTIFICATION_EVENT_ACTION))
    assertEquals(WabekNotificationsService::class.java.name, found?.name)
  }

  @Test fun sendsTheWordsToTheChatOfTheNotification() {
    server.enqueue(MockResponse().setBody("{\"success\":true}"))
    reply("  On its way ")
    val r = server.takeRequest(5, TimeUnit.SECONDS)!!
    assertEquals("POST /api/mobile/chats Bearer T1", "${r.method} ${r.path} ${r.getHeader("Authorization")}")
    val body = JSONObject(r.body.readUtf8())
    assertEquals(listOf("On its way", "C1", "N1"), listOf("text", "contact_id", "instance_id").map { body.getString(it) })
    assertEquals(0, shown().size)
  }

  @Test fun saysWhyAndKeepsTheWordsWhenRefused() {
    server.enqueue(MockResponse().setResponseCode(400).setBody("{\"error\":\"x\",\"code\":\"outside_window\"}"))
    reply("On its way")
    Thread.sleep(500)
    val text = shown().single().notification.extras.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT).toString()
    assertEquals("Too late\nOn its way", text)
  }

  @Test fun theSessionIsStoredEncryptedAndCanBeRemoved() {
    val raw = context.getSharedPreferences("wabek-link", 0).getString("session", "")!!
    assertEquals(false, raw.contains("T1"))
    assertEquals("T1", LinkStore.session(context)?.getString("token"))
    LinkStore.clear(context)
    assertNull(LinkStore.session(context))
  }
}
