package party.ultimatebingo.caller.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import kotlin.math.pow

object BingoColors {
    val Bg = Color(0xFF0B1020)
    val Card = Color(0xFF121A2F)
    val Elevated = Color(0xFF192440)
    val Border = Color(0xFF253357)
    val Text = Color(0xFFF1F5F9)
    val Muted = Color(0xFF94A3B8)
    val Primary = Color(0xFF3B82F6)
    val Success = Color(0xFF10B981)
    val Warn = Color(0xFFF59E0B)
    val Danger = Color(0xFFEF4444)
}

private val BingoDarkColors = darkColorScheme(
    primary = BingoColors.Primary,
    onPrimary = Color.White,
    secondary = BingoColors.Success,
    onSecondary = Color(0xFF052E16),
    tertiary = BingoColors.Warn,
    background = BingoColors.Bg,
    onBackground = BingoColors.Text,
    surface = BingoColors.Card,
    onSurface = BingoColors.Text,
    surfaceVariant = BingoColors.Elevated,
    onSurfaceVariant = BingoColors.Muted,
    outline = BingoColors.Border,
    error = BingoColors.Danger,
    onError = Color.White
)

@Composable
fun BingoStudioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = BingoDarkColors,
        content = content
    )
}

fun parseHexColor(hex: String, fallback: Color = Color(0xFF93C5FD)): Color {
    val clean = hex.trim().removePrefix("#")
    return try {
        when (clean.length) {
            6 -> Color(("FF$clean").toLong(16))
            8 -> Color(clean.toLong(16))
            else -> fallback
        }
    } catch (_: Throwable) {
        fallback
    }
}

fun contrastTextFor(bg: Color): Color {
    fun toLin(c: Float): Double =
        if (c <= 0.03928f) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    val lum = 0.2126 * toLin(bg.red) + 0.7152 * toLin(bg.green) + 0.0722 * toLin(bg.blue)
    return if (lum > 0.36) Color(0xFF111827) else Color.White
}
