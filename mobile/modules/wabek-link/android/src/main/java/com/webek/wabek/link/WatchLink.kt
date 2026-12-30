package com.webek.wabek.link

import android.content.Context
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable

/** Hands the session to the WABEK app on a paired Wear OS watch (same package and signature only). */
internal object WatchLink {
  const val PATH = "/wabek/session"

  fun push(context: Context) {
    // No Google Play services, or no watch app store on this phone: nothing to hand it to.
    runCatching {
      val request = PutDataMapRequest.create(PATH).apply {
        dataMap.putString("session", LinkStore.json(context) ?: "")
        dataMap.putLong("at", System.currentTimeMillis())
      }
      Wearable.getDataClient(context).putDataItem(request.asPutDataRequest().setUrgent())
        .addOnFailureListener { /* not available on this phone */ }
    }
  }
}
