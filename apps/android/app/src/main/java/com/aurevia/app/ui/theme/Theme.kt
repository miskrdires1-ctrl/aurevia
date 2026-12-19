package com.aurevia.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = BrandDark,
    onPrimary = Color.White,
    primaryContainer = BrandGoldSoft,
    onPrimaryContainer = BrandDark,
    secondary = BrandGold,
    onSecondary = BrandDark,
    secondaryContainer = BrandGoldSoft,
    onSecondaryContainer = BrandDark,
    tertiary = BrandGold,
    onTertiary = BrandDark,
    background = BrandWarm,
    onBackground = BrandText,
    surface = SurfaceLight,
    onSurface = BrandText,
    surfaceVariant = BrandWarm2,
    onSurfaceVariant = BrandMuted,
    outline = OutlineLight,
    outlineVariant = Color(0xFFEDEAE4),
    error = Danger600,
    onError = Color.White,
    errorContainer = Danger100,
    onErrorContainer = Color(0xFF5C1616),
)

private val DarkColors = darkColorScheme(
    primary = BrandGoldLight,
    onPrimary = BrandDark,
    primaryContainer = BrandDark2,
    onPrimaryContainer = OnDark,
    secondary = BrandGold,
    onSecondary = BrandDark,
    secondaryContainer = BrandDark2,
    onSecondaryContainer = OnDark,
    tertiary = BrandGold,
    onTertiary = BrandDark,
    background = BackgroundDark,
    onBackground = OnDark,
    surface = SurfaceDark,
    onSurface = OnDark,
    surfaceVariant = SurfaceVariantDark,
    onSurfaceVariant = OnDarkMuted,
    outline = OutlineDark,
    outlineVariant = Color(0xFF34312D),
    error = Color(0xFFF08A8A),
    onError = Color(0xFF3D0B0B),
    errorContainer = Color(0xFF6B1F1F),
    onErrorContainer = Color(0xFFFBD5D5),
)

@Composable
fun AureviaTheme(
    darkTheme: Boolean = false,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        typography = AppTypography,
        content = content,
    )
}
