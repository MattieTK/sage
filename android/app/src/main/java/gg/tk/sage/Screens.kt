package gg.tk.sage

import android.annotation.SuppressLint
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** the app's own screens, in front of the page */
sealed interface Screen {
    /** choosing where the notes live, for the first time */
    data object Welcome : Screen
    /** typing a server's address */
    data object Address : Screen
    data object Servers : Screen
    /** something's in the way of the page */
    data class Notice(val title: String, val text: String, val button: String, val act: () -> Unit, val changeServer: Boolean = true) : Screen
}

class Actions(
    val hosted: () -> Unit,
    val ownServer: () -> Unit,
    val connect: (String) -> Unit,
    val open: (Server) -> Unit,
    val remove: (Server) -> Unit,
    val servers: () -> Unit,
    val back: () -> Unit,
)

@Composable
fun Screens(screen: Screen, servers: List<Server>, current: Server?, busy: Boolean, removing: Server?, error: String?, can: Actions) = SageTheme {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.paper)) {
        // the valley stays put while the words in front of it change
        if (screen != Screen.Servers) Landscape()
        AnimatedContent(
            screen,
            transitionSpec = { (fadeIn(tween(260, 60)) + slideInVertically(tween(320, 60, FastOutSlowInEasing)) { it / 40 }) togetherWith fadeOut(tween(110)) },
            contentKey = { if (it is Screen.Notice) it.title else it },
            label = "screen",
        ) { now ->
            when (now) {
                Screen.Welcome -> Welcome(busy, error, can)
                Screen.Address -> Address(busy, error, can)
                Screen.Servers -> Servers(servers, current, busy, removing, error, can)
                is Screen.Notice -> Notice(now, current, busy, error, can)
            }
        }
    }
}

/** the homepage's painting, along the bottom of the screen */
@SuppressLint("DiscouragedApi")
@Composable
private fun Landscape() {
    val p = LocalPalette.current
    val context = LocalContext.current
    val painting = remember { context.resources.getIdentifier("valley", "drawable", context.packageName) }
    // it comes up with the morning
    val arrive = remember { Animatable(0f) }
    LaunchedEffect(Unit) { arrive.animateTo(1f, tween(900, easing = FastOutSlowInEasing)) }
    // by night the same valley under a dark sky, a little lighter at the horizon. src/app/app.css does this too.
    val night = remember { ColorFilter.tint(Color(0xFF28505A), BlendMode.Multiply) }
    BoxWithConstraints(Modifier.fillMaxSize().graphicsLayer { alpha = arrive.value; translationY = (1 - arrive.value) * 24.dp.toPx() }) {
        // below the words, which need about this much
        val tall = (maxHeight - 340.dp).coerceIn(280.dp, 640.dp)
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(tall)) {
            Image(
                painterResource(if (painting != 0) painting else R.drawable.valley_drawn),
                contentDescription = null,
                contentScale = if (painting != 0) ContentScale.Crop else ContentScale.FillWidth,
                // the thyme in front and the cypresses behind it
                alignment = BiasAlignment(-0.94f, 1f),
                colorFilter = if (p.dark) night else null,
                modifier = Modifier.fillMaxSize(),
            )
            Box(Modifier.fillMaxWidth().height(tall * 0.34f).background(Brush.verticalGradient(listOf(p.paper, p.paper.copy(alpha = 0f)))))
        }
    }
}

/** words at the top and what to do at the bottom, with the valley between them */
@Composable
private fun Front(title: AnnotatedString, text: String, actions: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 26.dp),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 32.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(painterResource(R.drawable.ic_mark), null, tint = if (p.dark) p.ink else p.pine, modifier = Modifier.size(30.dp))
                    Text("Sage", style = Title.copy(fontSize = 27.sp, lineHeight = 30.sp), color = p.ink, modifier = Modifier.padding(start = 7.dp))
                }
                Text(title, style = Title, color = p.ink, modifier = Modifier.padding(top = 34.dp).semantics { heading() })
                Text(text, style = Body, color = p.soft, modifier = Modifier.padding(top = 16.dp).widthIn(max = 400.dp))
            }
            Column(Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = actions)
        }
    }
}

@Composable
private fun Welcome(busy: Boolean, error: String?, can: Actions) = Front(
    title("A notebook for you and ", "your\u00A0agents."),
    "Write, plan and look things up, with or without a connection.",
) {
    Trouble(error)
    Act("Start on sage.tk.gg", busy = busy, primary = true, onClick = can.hosted)
    Act("Use your own server", enabled = !busy, onClick = can.ownServer)
}

@Composable
private fun Address(busy: Boolean, error: String?, can: Actions) {
    val p = LocalPalette.current
    var typed by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Front(title("Your notes, ", "your\u00A0server."), "Type the address where you open Sage in a browser.") {
        Trouble(error)
        BasicTextField(
            typed,
            { typed = it },
            singleLine = true,
            enabled = !busy,
            textStyle = Body.copy(color = p.ink),
            cursorBrush = SolidColor(p.accent),
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
            keyboardActions = KeyboardActions(onGo = { can.connect(typed) }),
            modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "Server address" },
            decorationBox = { field ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 54.dp).clip(RoundedCornerShape(16.dp)).background(p.card).border(1.5.dp, if (error != null) p.bad else p.edge, RoundedCornerShape(16.dp)).padding(horizontal = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) {
                        if (typed.isEmpty()) Text("notes.example.com", style = Body, color = p.soft.copy(alpha = 0.65f))
                        field()
                    }
                }
            },
        )
        Act("Connect", busy = busy, enabled = typed.isNotBlank(), primary = true) { can.connect(typed) }
        Act("Back", quiet = true, onClick = can.back)
    }
}

@Composable
private fun Notice(notice: Screen.Notice, current: Server?, busy: Boolean, error: String?, can: Actions) =
    Front(AnnotatedString(notice.title), notice.text) {
        Trouble(error)
        Act(notice.button, busy = busy, primary = true, onClick = notice.act)
        if (notice.changeServer) Act(listOfNotNull(current?.host, "Change server").joinToString(" · "), quiet = true, onClick = can.servers)
    }

@Composable
private fun Servers(servers: List<Server>, current: Server?, busy: Boolean, removing: Server?, error: String?, can: Actions) {
    val p = LocalPalette.current
    var asking by remember { mutableStateOf<Server?>(null) }
    Column(
        Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).verticalScroll(rememberScrollState()).padding(horizontal = 22.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(top = 44.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title("Where your ", "notes\u00A0live"), style = Title.copy(fontSize = 38.sp, lineHeight = 40.sp), color = p.ink, modifier = Modifier.semantics { heading() })
            Text("Each Sage has its own account and workspaces.", style = Body.copy(fontSize = 16.sp), color = p.soft, modifier = Modifier.padding(bottom = 16.dp))
            for (server in servers) {
                val on = server == current
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(p.card).border(if (on) 1.5.dp else 1.dp, if (on) p.accent else p.line, RoundedCornerShape(18.dp))
                        .clickable(enabled = !busy, role = Role.Button) { can.open(server) }.semantics { selected = on }.padding(start = 16.dp, top = 12.dp, bottom = 12.dp, end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(40.dp).clip(CircleShape).background(p.accent.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                        Icon(painterResource(if (server.hosted) R.drawable.ic_mark else R.drawable.ic_server), null, tint = p.accent, modifier = Modifier.size(21.dp))
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                        Text(server.host, style = Body.copy(fontWeight = FontWeight.Medium, lineHeight = 22.sp), color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(if (server.hosted) "Hosted Sage" else "Your own server", style = Body.copy(fontSize = 14.sp, lineHeight = 19.sp), color = p.soft)
                    }
                    if (on) Icon(painterResource(R.drawable.ic_check), "Open now", tint = p.accent, modifier = Modifier.size(22.dp))
                    IconButton(enabled = !busy, onClick = { asking = server }) {
                        if (server == removing) CircularProgressIndicator(Modifier.size(18.dp), color = p.accent, strokeWidth = 2.dp)
                        else Icon(painterResource(R.drawable.ic_trash), "Remove ${server.host}", tint = p.soft, modifier = Modifier.size(20.dp))
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Trouble(error)
            if (servers.none { it.hosted }) Act("Start on sage.tk.gg", busy = busy && removing == null, onClick = can.hosted)
            Act("Add your own server", enabled = !busy, onClick = can.ownServer)
            if (current != null) Act("Back", quiet = true, enabled = !busy, onClick = can.back)
        }
    }
    asking?.let { server ->
        AlertDialog(
            onDismissRequest = { asking = null },
            title = { Text("Remove ${server.host}?") },
            text = { Text("This deletes its notes and sign-in from this phone. What’s synced stays on the server. Changes that haven’t synced, and workspaces that are only on this device, are lost.") },
            confirmButton = { TextButton({ asking = null; can.remove(server) }) { Text("Remove", color = p.bad) } },
            dismissButton = { TextButton({ asking = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun title(plain: String, emphasis: String) = buildAnnotatedString {
    append(plain)
    withStyle(SpanStyle(color = LocalPalette.current.accent, fontStyle = FontStyle.Italic)) { append(emphasis) }
}

@Composable
private fun ColumnScope.Trouble(error: String?) = AnimatedVisibility(error != null) {
    val p = LocalPalette.current
    Text(
        error.orEmpty(), style = Body.copy(fontSize = 15.sp, lineHeight = 21.sp), color = p.bad,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(p.badBack).padding(horizontal = 16.dp, vertical = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
    )
}

@Composable
private fun Act(text: String, primary: Boolean = false, quiet: Boolean = false, busy: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val p = LocalPalette.current
    // what can't be pressed yet is paler, and as solid as the rest: there's a meadow behind it
    val back = if (primary) (if (enabled) p.pine else lerp(p.pine, p.card, 0.55f)) else if (quiet) p.card.copy(alpha = 0.86f) else p.card
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (quiet) 46.dp else 54.dp).clip(CircleShape).background(back)
            .then(if (primary || quiet) Modifier else Modifier.border(1.dp, p.edge, CircleShape))
            .clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick).padding(horizontal = 20.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = if (primary) p.onPine else p.accent, strokeWidth = 2.dp)
        Text(
            text, color = if (primary) p.onPine else if (quiet) p.quiet else p.ink, textAlign = TextAlign.Center,
            style = Body.copy(fontSize = if (quiet) 15.sp else 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium),
        )
    }
}
