package com.webek.wabek.link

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

/** The session for the work done without the app, encrypted with a key that never leaves the Keystore. */
internal object LinkStore {
  private const val ALIAS = "wabek-link"
  private const val ENTRY = "session"
  private fun prefs(context: Context) = context.getSharedPreferences("wabek-link", Context.MODE_PRIVATE)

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

  fun save(context: Context, json: String) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
    val sealed = cipher.iv + cipher.doFinal(json.toByteArray())
    prefs(context).edit().putString(ENTRY, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
  }

  fun clear(context: Context) = prefs(context).edit().remove(ENTRY).apply()

  fun json(context: Context): String? = runCatching {
    val sealed = Base64.decode(prefs(context).getString(ENTRY, null) ?: return null, Base64.NO_WRAP)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, 12)) }
    String(cipher.doFinal(sealed, 12, sealed.size - 12))
  }.getOrNull()

  fun session(context: Context): JSONObject? = json(context)?.let { runCatching { JSONObject(it) }.getOrNull() }
}
