package com.webek.wabek.wear

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** What the phone hands over (modules/wabek-link, WatchLink.kt). */
data class Session(val token: String, val api: String, val lang: String) {
  private val claims: JSONObject by lazy {
    runCatching { JSONObject(String(Base64.decode(token.split(".")[1], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING))) }.getOrDefault(JSONObject())
  }
  val issued: Long get() = claims.optLong("iat")
  /** The account and the workspace the token is for. */
  val account: String get() = claims.optString("userId") + "/" + claims.optString("ws")

  fun json(): String = JSONObject().put("token", token).put("api", api).put("lang", lang).toString()

  companion object {
    fun of(json: String?): Session? = runCatching {
      JSONObject(json!!).let { Session(it.getString("token"), it.getString("api"), it.optString("lang", "en")) }
    }.getOrNull()
  }
}

/** The session on the watch, encrypted with a key that never leaves its Keystore. */
object SessionStore {
  private const val ALIAS = "wabek-watch"
  private const val ENTRY = "session"
  private fun prefs(context: Context) = context.getSharedPreferences("wabek-watch", Context.MODE_PRIVATE)

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build()
      )
      generateKey()
    }
  }

  fun save(context: Context, session: Session?) {
    if (session == null) return prefs(context).edit().remove(ENTRY).apply()
    runCatching {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
      val sealed = cipher.iv + cipher.doFinal(session.json().toByteArray())
      prefs(context).edit().putString(ENTRY, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
    }
  }

  fun load(context: Context): Session? = runCatching {
    val sealed = Base64.decode(prefs(context).getString(ENTRY, null)!!, Base64.NO_WRAP)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, 12)) }
    Session.of(String(cipher.doFinal(sealed, 12, sealed.size - 12)))
  }.getOrNull()
}
