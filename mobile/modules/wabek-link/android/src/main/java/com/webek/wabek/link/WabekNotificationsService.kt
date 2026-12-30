package com.webek.wabek.link

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.notifications.notifications.model.TextInputNotificationResponse
import expo.modules.notifications.service.NotificationsService
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/**
 * "Reply" on a message notification, on the phone or on the watch it is mirrored to. Sent here and
 * not in JavaScript, so it also works while the app is closed. Everything else is Expo's.
 */
class WabekNotificationsService : NotificationsService() {
  // Already on a thread of its own (NotificationsService.onReceive), with about ten seconds to finish.
  override fun onReceiveNotificationResponse(context: Context, intent: Intent) {
    val response = getNotificationResponseFromBroadcastIntent(intent)
    if (response.actionIdentifier != "reply" || response !is TextInputNotificationResponse) {
      return super.onReceiveNotificationResponse(context, intent)
    }
    val request = response.notification.notificationRequest
    val text = response.userText?.trim().orEmpty()
    val session = LinkStore.session(context)
    val problem = when {
      text.isEmpty() -> null
      session == null -> "failed"
      else -> send(session, request.content.body ?: JSONObject(), text)
    }
    // Also takes away the "sending" sign the system shows until the notification changes.
    dismiss(context, arrayOf(request.identifier))
    if (problem != null) {
      val problems = session?.optJSONObject("problems")
      notSent(context, request.content.title.orEmpty(), text, problems?.optString(problem)?.ifEmpty { null } ?: problems?.optString("failed") ?: "Not sent")
    }
  }

  /** null = sent, else the reason. */
  private fun send(session: JSONObject, data: JSONObject, text: String): String? = try {
    val body = JSONObject().put("text", text)
    for (key in listOf("contact_id", "instance_id", "channel_account_id")) data.optString(key).takeIf { it.isNotEmpty() }?.let { body.put(key, it) }
    val http = URL(session.getString("api") + "/api/mobile/chats").openConnection() as HttpURLConnection
    try {
      http.requestMethod = "POST"
      http.connectTimeout = 3000
      http.readTimeout = 6000
      http.doOutput = true
      http.setRequestProperty("Content-Type", "application/json")
      http.setRequestProperty("Authorization", "Bearer " + session.getString("token"))
      http.setRequestProperty("X-WABEK-Client", "mobile/1.0.0")
      http.outputStream.use { it.write(body.toString().toByteArray()) }
      if (http.responseCode == 200) null
      else runCatching { JSONObject(http.errorStream.bufferedReader().readText()).optString("code") }.getOrNull()?.ifEmpty { null } ?: "failed"
    } finally {
      http.disconnect()
    }
  } catch (e: java.net.SocketTimeoutException) {
    // It may have arrived: saying "not sent" would make people send it twice.
    "unknown"
  } catch (e: Exception) {
    "failed"
  }

  /** The words are kept: a new notification says why and holds what was typed. */
  private fun notSent(context: Context, title: String, text: String, why: String) {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?.let { PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    val id = (System.currentTimeMillis() and 0x7fffffff).toInt()
    NotificationManagerCompat.from(context).notify(
      "wabek-reply", id,
      NotificationCompat.Builder(context, "messages")
        .setSmallIcon(android.R.drawable.stat_notify_error)
        .setContentTitle(title)
        .setSubText(why)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText("$why\n$text"))
        .setContentIntent(open)
        .setAutoCancel(true)
        .build()
    )
  }
}
