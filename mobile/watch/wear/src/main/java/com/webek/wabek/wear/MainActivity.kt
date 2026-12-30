package com.webek.wabek.wear

import android.app.RemoteInput
import android.os.Bundle
import android.text.format.DateFormat
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.TitleCard
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import androidx.wear.input.RemoteInputIntentHelper
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.wear.compose.material3.Text as Words

private val Teal = Color(0xFF12B5BE)
private val Green = Color(0xFF8BE07A)
private val Deep = Color(0xFF0E454A)
private val Card = Color(0xFF1F2527)
private val Quiet = Color(0xFFA9B4B6)

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val demo = if (BuildConfig.DEBUG) intent.getStringExtra("demo") else null
    if (demo != null) Store.demo(demo) else Store.start(applicationContext)
    val open = if (demo != null) intent.getStringExtra("open") else null
    setContent { App(open) }
  }
}

@Composable
private fun App(open: String?) {
  val state by Store.state.collectAsStateWithLifecycle()
  val nav = rememberSwipeDismissableNavController()
  // Runs only while the app is on the wrist's screen.
  Repeat(state.session?.token, 30_000) { Store.load() }
  LaunchedEffect(open) { if (open != null) nav.navigate("chat/$open") }
  MaterialTheme(colorScheme = ColorScheme(primary = Teal, onPrimary = Color.Black, primaryContainer = Deep, onPrimaryContainer = Color.White, surfaceContainer = Card)) {
    CompositionLocalProvider(LocalLayoutDirection provides if (state.arabic) LayoutDirection.Rtl else LayoutDirection.Ltr) {
      AppScaffold {
        SwipeDismissableNavHost(nav, startDestination = "chats") {
          composable("chats") { Chats(state) { nav.navigate("chat/$it") } }
          composable("chat/{id}") { entry -> Thread(state, entry.arguments?.getString("id").orEmpty()) }
        }
      }
    }
  }
}

@Composable
private fun Repeat(key: Any?, every: Long, work: suspend () -> Unit) {
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(key, owner) {
    owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
      while (true) {
        work()
        delay(every)
      }
    }
  }
}

@Composable
private fun Chats(state: State, open: (String) -> Unit) {
  val list = rememberScalingLazyListState()
  val scope = rememberCoroutineScope()
  val ar = state.arabic
  val ask = signIn()
  if (state.session != null && state.chats == null && state.problem == null) return Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
  ScreenScaffold(scrollState = list) { padding ->
    ScalingLazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = padding) {
      item { ListHeader { Words(if (state.session == null) "WABEK" else Text.Chats.of(ar), color = Green) } }
      val notice = if (state.session == null) ask else state.problem?.of(ar) ?: if (state.chats?.isEmpty() == true) Text.Empty.of(ar) else null
      if (notice != null) item { Words(notice, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), textAlign = TextAlign.Center, color = Quiet, fontSize = 13.sp) }
      if (state.session == null || (state.chats == null && state.problem != null)) item {
        FilledTonalButton(onClick = { scope.launch { Store.load() } }, modifier = Modifier.fillMaxWidth()) { Words(Text.Retry.of(ar), Modifier.fillMaxWidth(), textAlign = TextAlign.Center) }
      }
      items(state.chats.orEmpty(), key = { it.id }) { ChatCard(it, ar) { open(it.id) } }
    }
  }
}

/** Before the phone has said which language to use: the watch's own. */
@Composable
private fun signIn(): String = Text.OpenPhone.of(LocalConfiguration.current.locales[0].language == "ar")

@Composable
private fun ChatCard(chat: Chat, ar: Boolean, open: () -> Unit) {
  TitleCard(
    onClick = open,
    title = { Words(chat.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
    time = { Words(time(chat.at, ar), color = if (chat.unread > 0) Green else Quiet, fontSize = 11.sp) },
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
      val words = chat.preview.ifEmpty { Text.ofKind(chat.kind, ar) }
      Words(if (chat.mine) "${Text.You.of(ar)} $words" else words, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis, color = Quiet, fontSize = 13.sp)
      if (chat.unread > 0) Words("${chat.unread}", Modifier.background(Green, CircleShape).padding(horizontal = 7.dp, vertical = 1.dp), color = Color.Black, fontSize = 11.sp)
    }
  }
}

@Composable
private fun Thread(state: State, id: String) {
  val ar = state.arabic
  val list = rememberScalingLazyListState()
  val scope = rememberCoroutineScope()
  var messages by remember { mutableStateOf<List<Message>?>(null) }
  var problem by remember { mutableStateOf<Text?>(null) }
  var sending by remember { mutableStateOf<String?>(null) }
  // What could not be sent stays on the screen, to send again.
  var unsent by remember { mutableStateOf<String?>(null) }

  suspend fun load() {
    if (state.demo) { messages = Demo.thread(ar); return }
    try {
      messages = Api.thread(id)
      Store.opened(id)
      if (unsent == null) problem = null
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      if (messages == null) problem = Api.problem(e)
    }
  }

  fun send(text: String) {
    if (text.isBlank() || sending != null || state.demo) return
    sending = text
    problem = null
    unsent = null
    scope.launch {
      try {
        Api.reply(id, text.trim())
        load()
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        problem = Api.problem(e)
        unsent = text
      } finally {
        sending = null
      }
    }
  }

  Repeat(id, 10_000) { load() }
  val shown = messages
  val name = state.chats?.find { it.id == id }?.name.orEmpty()
  LaunchedEffect(shown?.lastOrNull()?.id) { if (!shown.isNullOrEmpty()) list.scrollToItem(shown.size) }

  if (shown == null && problem == null) return Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
  ScreenScaffold(scrollState = list) { padding ->
    ScalingLazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = padding) {
      item { ListHeader { Words(name, color = Green, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
      items(shown.orEmpty(), key = { it.id }) { Bubble(it, ar) }
      sending?.let { text -> item { Bubble(Message("", text, null, null, mine = true, failed = false), ar) } }
      problem?.let { p -> item { Words(p.of(ar), Modifier.fillMaxWidth().padding(horizontal = 8.dp), color = Color(0xFFFFB870), fontSize = 12.sp, textAlign = TextAlign.Center) } }
      unsent?.let { text -> item { FilledTonalButton(onClick = { send(text) }, modifier = Modifier.fillMaxWidth(), secondaryLabel = { Words(text, maxLines = 2, overflow = TextOverflow.Ellipsis) }) { Words(Text.Retry.of(ar), Modifier.fillMaxWidth(), textAlign = TextAlign.Center) } } }
      if (shown == null) item { FilledTonalButton(onClick = { problem = null; scope.launch { load() } }, modifier = Modifier.fillMaxWidth()) { Words(Text.Retry.of(ar), Modifier.fillMaxWidth(), textAlign = TextAlign.Center) } }
      else {
        item { ReplyButton(ar, sending == null, ::send) }
        item { ListHeader { Words(Text.Quick.of(ar), color = Quiet, fontSize = 12.sp) } }
        items(Text.quickReplies) { q -> FilledTonalButton(onClick = { send(q.of(ar)) }, enabled = sending == null, modifier = Modifier.fillMaxWidth()) { Words(q.of(ar)) } }
      }
    }
  }
}

/** The watch's own voice, keyboard and emoji input. */
@Composable
private fun ReplyButton(ar: Boolean, enabled: Boolean, send: (String) -> Unit) {
  val label = Text.Reply.of(ar)
  val input = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    result.data?.let { RemoteInput.getResultsFromIntent(it)?.getCharSequence("text") }?.let { send(it.toString()) }
  }
  Button(
    onClick = {
      val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
      RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder("text").setLabel(label).build()))
      input.launch(intent)
    },
    enabled = enabled,
    modifier = Modifier.fillMaxWidth(),
  ) { Words(label, Modifier.fillMaxWidth(), textAlign = TextAlign.Center) }
}

@Composable
private fun Bubble(m: Message, ar: Boolean) {
  Box(Modifier.fillMaxWidth(), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
    Column(
      Modifier.widthIn(max = 160.dp).background(if (m.mine) Deep else Card, RoundedCornerShape(14.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
      horizontalAlignment = Alignment.End,
    ) {
      Words(m.text.ifEmpty { Text.ofKind(m.kind, ar) }, fontSize = 13.sp, fontStyle = if (m.text.isEmpty()) FontStyle.Italic else FontStyle.Normal)
      val time = time(m.at, ar)
      if (time.isNotEmpty() || m.failed) Words(if (m.failed) "⚠ $time" else time, color = if (m.failed) Color(0xFFFFB870) else Quiet, fontSize = 10.sp)
    }
  }
}

/** "14:05" today, "3 Dec" before; the hours as the watch shows them. */
@Composable
private fun time(at: String?, ar: Boolean): String {
  val context = LocalContext.current
  return remember(at, ar) {
    runCatching {
      val instant = runCatching { Instant.parse(at) }.getOrElse { OffsetDateTime.parse(at).toInstant() }
      val then = instant.atZone(ZoneId.systemDefault())
      val today = then.toLocalDate() == java.time.LocalDate.now()
      val pattern = if (!today) "d MMM" else if (DateFormat.is24HourFormat(context)) "HH:mm" else "h:mm a"
      then.format(DateTimeFormatter.ofPattern(pattern, if (ar) Locale.forLanguageTag("ar-u-nu-latn") else Locale.UK))
    }.getOrDefault("")
  }
}
