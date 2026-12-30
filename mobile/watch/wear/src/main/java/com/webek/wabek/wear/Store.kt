package com.webek.wabek.wear

import android.annotation.SuppressLint
import android.content.Context
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class State(val session: Session? = null, val chats: List<Chat>? = null, val problem: Text? = null, val demo: Boolean = false) {
  val arabic: Boolean get() = session?.lang == "ar"
}

@SuppressLint("StaticFieldLeak") // the application's context
object Store {
  private val now = MutableStateFlow(State())
  val state = now.asStateFlow()
  private var context: Context? = null
  @Volatile private var refusedToken: String? = null

  @Synchronized
  fun start(app: Context) {
    if (context != null) return
    context = app
    now.update { it.copy(session = SessionStore.load(app)) }
  }

  fun demo(lang: String) = now.update { State(Session("", "", lang), Demo.chats(lang == "ar"), demo = true) }

  /** The phone leaves its session again and again; the one here can be newer (Api.refreshToken). */
  @Synchronized
  fun fromPhone(next: Session?) {
    if (now.value.demo || (next != null && next.token == refusedToken)) return
    val mine = now.value.session
    if (next != null && mine != null && mine.account == next.account && mine.issued > next.issued) use(mine.copy(api = next.api, lang = next.lang))
    else use(next)
  }

  @Synchronized
  fun renewed(from: Session, token: String) {
    if (now.value.session?.token == from.token) use(from.copy(token = token))
  }

  /** The server no longer takes this token: the phone may have left a newer one. */
  @Synchronized
  fun refused(token: String) {
    if (now.value.session?.token != token) return
    refusedToken = token
    use(null)
    context?.let { PhoneLink.ask(it) }
  }

  /** null: signed out on the phone. */
  private fun use(next: Session?) {
    val mine = now.value.session
    if (next == mine) return
    context?.let { SessionStore.save(it, next) }
    now.update { it.copy(session = next, chats = if (next != null && next.account == mine?.account) it.chats else null, problem = null) }
  }

  suspend fun load() {
    if (now.value.demo) return
    if (now.value.session == null) return context?.let { PhoneLink.ask(it) } ?: Unit
    Api.refreshToken()
    try {
      val chats = Api.chats()
      now.update { it.copy(chats = chats, problem = null) }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      now.update { it.copy(problem = if (it.session == null) null else Api.problem(e)) }
    }
  }

  fun opened(id: String) = now.update { s -> s.copy(chats = s.chats?.map { if (it.id == id) it.copy(unread = 0) else it }) }
}
