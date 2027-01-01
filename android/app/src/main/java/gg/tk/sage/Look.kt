package gg.tk.sage

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** The homepage's colours (src/home/home.css) by day, and its night sky after dark. src/app/app.css has the same ones for the page. */
class Palette(
    val paper: Color, val card: Color, val ink: Color, val soft: Color, val line: Color, val edge: Color,
    val pine: Color, val onPine: Color, val accent: Color, val quiet: Color, val badBack: Color, val bad: Color, val dark: Boolean,
)

val Day = Palette(
    paper = Color(0xFFFBF5E6), card = Color(0xFFFFFEF8), ink = Color(0xFF182F25), soft = Color(0xFF435348), line = Color(0xFFDEDFD3), edge = Color(0xFF8B9E8B),
    pine = Color(0xFF28573E), onPine = Color.White, accent = Color(0xFF387253), quiet = Color(0xFF28573E), badBack = Color(0xFFFEE8DC), bad = Color(0xFF862800), dark = false,
)
val Night = Palette(
    paper = Color(0xFF0A242D), card = Color(0xFF14323A), ink = Color(0xFFFAF6E9), soft = Color(0xFFCBD5C9), line = Color(0xFF27464D), edge = Color(0xFF5B777A),
    pine = Color(0xFFFAF6E9), onPine = Color(0xFF182F25), accent = Color(0xFFFBDFA6), quiet = Color(0xFFFBDFA6), badBack = Color(0xFF4A2A20), bad = Color(0xFFFFD2BD), dark = true,
)

val LocalPalette = staticCompositionLocalOf { Day }

@OptIn(ExperimentalTextApi::class)
private fun grotesk(weight: FontWeight) = Font(R.font.space_grotesk, weight, variationSettings = FontVariation.Settings(weight, FontStyle.Normal))

@OptIn(ExperimentalTextApi::class)
private fun newsreader(file: Int, style: FontStyle) =
    // the cut for large sizes, which the web picks by itself
    Font(file, FontWeight.Medium, style, variationSettings = FontVariation.Settings(FontVariation.weight(500), FontVariation.Setting("opsz", 48f)))

val Grotesk = FontFamily(grotesk(FontWeight.Normal), grotesk(FontWeight.Medium), grotesk(FontWeight.SemiBold))
val Newsreader = FontFamily(newsreader(R.font.newsreader, FontStyle.Normal), newsreader(R.font.newsreader_italic, FontStyle.Italic))

val Title = TextStyle(fontFamily = Newsreader, fontWeight = FontWeight.Medium, fontSize = 46.sp, lineHeight = 46.sp, letterSpacing = (-0.035).em)
val Body = TextStyle(fontFamily = Grotesk, fontSize = 17.sp, lineHeight = 25.sp)

@Composable
fun SageTheme(content: @Composable () -> Unit) {
    val p = if (isSystemInDarkTheme()) Night else Day
    val scheme = (if (p.dark) darkColorScheme() else lightColorScheme()).copy(
        primary = p.quiet, onPrimary = p.onPine, background = p.paper, onBackground = p.ink, surface = p.card, onSurface = p.ink,
        surfaceContainerHigh = p.card, onSurfaceVariant = p.soft, error = p.bad, outline = p.edge,
    )
    val type = Typography().run {
        copy(
            headlineSmall = Title.copy(fontSize = 26.sp, lineHeight = 30.sp, letterSpacing = (-0.025).em),
            bodyMedium = Body.copy(fontSize = 15.sp, lineHeight = 22.sp),
            bodyLarge = Body,
            labelLarge = labelLarge.copy(fontFamily = Grotesk, fontSize = 15.sp),
        )
    }
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(scheme, typography = type, content = content) }
}
