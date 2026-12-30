package com.webek.wabek.wear

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

data class Chat(val id: String, val name: String, val preview: String, val kind: String?, val at: String?, val unread: Int, val mine: Boolean)
data class Message(val id: String, val text: String, val kind: String?, val at: String?, val mine: Boolean, val failed: Boolean)

class Refused(val code: String) : Exception(code)
class SignedOut : Exception()

/** The calls of pages/api/mobile/chats.ts. */
object Api {
  private fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key)
  private fun <T> JSONArray.map(f: (JSONObject) -> T): List<T> = (0 until length()).map { f(getJSONObject(it)) }

  suspend fun chats(): List<Chat> = call("GET", "/api/mobile/chats").getJSONArray("chats").map {
    Chat(it.getString("id"), it.text("name").orEmpty(), it.text("preview").orEmpty(), it.text("kind"), it.text("at"), it.optInt("unread"), it.optBoolean("mine"))
  }

  suspend fun thread(id: String): List<Message> =
    call("GET", "/api/mobile/chats?id=" + URLEncoder.encode(id, "UTF-8")).getJSONArray("messages").map {
      Message(it.getString("id"), it.text("text").orEmpty(), it.text("kind"), it.text("at"), it.optBoolean("mine"), it.optBoolean("failed"))
    }

  suspend fun reply(id: String, text: String) {
    call("POST", "/api/mobile/chats", JSONObject().put("id", id).put("text", text))
  }

  /** A token lasts seven days; one in use is replaced once a day, as the phone does. */
  suspend fun refreshToken() {
    val session = Store.state.value.session ?: return
    if (session.issued == 0L || System.currentTimeMillis() / 1000 - session.issued < 86400) return
    val token = runCatching { call("POST", "/api/mobile/session").text("token") }.getOrNull() ?: return
    Store.renewed(session, token)
  }

  fun problem(e: Throwable): Text = when (e) {
    is SignedOut -> Text.OpenPhone
    is Refused -> when (e.code) {
      "outside_window" -> Text.Window
      "number_offline", "number_removed" -> Text.Offline
      "opted_out" -> Text.OptedOut
      "limit" -> Text.Limit
      else -> Text.Failed
    }
    else -> Text.NoNetwork
  }

  private suspend fun call(method: String, path: String, body: JSONObject? = null): JSONObject = withContext(Dispatchers.IO) {
    val session = Store.state.value.session ?: throw SignedOut()
    val http = URL(session.api + path).openConnection() as HttpURLConnection
    try {
      http.requestMethod = method
      http.connectTimeout = 15000
      http.readTimeout = 25000
      http.setRequestProperty("Authorization", "Bearer " + session.token)
      http.setRequestProperty("X-WABEK-Client", "watch/1.0.0")
      if (body != null) {
        http.doOutput = true
        http.setRequestProperty("Content-Type", "application/json")
        http.outputStream.use { it.write(body.toString().toByteArray()) }
      }
      val status = http.responseCode
      if (status == 401) {
        Store.refused(session.token)
        throw SignedOut()
      }
      if (status != 200) {
        val text = http.errorStream?.bufferedReader()?.readText().orEmpty()
        throw Refused(runCatching { JSONObject(text).getString("code") }.getOrDefault("failed"))
      }
      val text = http.inputStream.bufferedReader().readText()
      runCatching { JSONObject(text) }.getOrElse { throw IOException("not JSON") }
    } finally {
      http.disconnect()
    }
  }
}
