package com.webek.wabek.wear

import android.content.Context
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService

class PhoneLink : WearableListenerService() {
  override fun onDataChanged(events: DataEventBuffer) {
    Store.start(applicationContext)
    for (e in events) if (e.type == DataEvent.TYPE_CHANGED) take(e.dataItem)
  }

  companion object {
    private const val PATH = "/wabek/session"

    private fun take(item: DataItem) {
      if (item.uri.path == PATH) Store.fromPhone(Session.of(DataMapItem.fromDataItem(item).dataMap.getString("session")))
    }

    /** What the phone left for this watch: at the start, and when the session here is refused. */
    fun ask(context: Context) {
      runCatching {
        Wearable.getDataClient(context).dataItems.addOnSuccessListener { items ->
          items.forEach { take(it) }
          items.release()
        }
      }
    }
  }
}
