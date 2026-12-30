package com.webek.wabek.link

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WabekLinkModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("WabekLink")
    Function("setSession") { json: String ->
      LinkStore.save(context, json)
      WatchLink.push(context)
    }
    Function("clearSession") {
      LinkStore.clear(context)
      WatchLink.push(context)
    }
  }
}
