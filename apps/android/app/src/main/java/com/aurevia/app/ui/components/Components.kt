package com.aurevia.app.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import com.aurevia.app.ui.theme.Amber100
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm2
import com.aurevia.app.ui.theme.Danger100
import com.aurevia.app.ui.theme.Danger600
import com.aurevia.app.ui.theme.Info100
import com.aurevia.app.ui.theme.Info600
import com.aurevia.app.ui.theme.Neutral100
import com.aurevia.app.ui.theme.Neutral600
import com.aurevia.app.ui.theme.OnDarkMuted
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Teal100
import com.aurevia.app.ui.theme.Teal600
import com.aurevia.app.ui.theme.Urgent100
import com.aurevia.app.ui.theme.Urgent600
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import com.aurevia.app.util.TimeFmt

data class Tone(val container: Color, val content: Color)

fun orderStatusTone(status: String): Tone = when (status) {
    "PENDING" -> Tone(Warning100, Warning600)
    "CONFIRMED" -> Tone(Info100, Info600)
    "PREPARING" -> Tone(Amber100, Amber600)
    "READY" -> Tone(Success100, Success600)
    "SERVED" -> Tone(Teal100, Teal600)
    "COMPLETED" -> Tone(Neutral100, Neutral600)
    "CANCELLED" -> Tone(Danger100, Danger600)
    else -> Tone(Neutral100, Neutral600)
}

fun ticketStatusTone(status: String): Tone = when (status) {
    "QUEUED" -> Tone(Info100, Info600)
    "PREPARING" -> Tone(Amber100, Amber600)
    "READY" -> Tone(Success100, Success600)
    "COMPLETED" -> Tone(Neutral100, Neutral600)
    "CANCELLED" -> Tone(Danger100, Danger600)
    else -> Tone(Neutral100, Neutral600)
}

fun priorityTone(priority: String): Tone = when (priority) {
    "URGENT" -> Tone(Urgent100, Urgent600)
    "HIGH" -> Tone(Warning100, Warning600)
    else -> Tone(Neutral100, Neutral600)
}

fun paymentStatusTone(status: String): Tone = when (status) {
    "PENDING" -> Tone(Warning100, Warning600)
    "COMPLETED" -> Tone(Success100, Success600)
    "FAILED", "CANCELLED" -> Tone(Danger100, Danger600)
    "PARTIALLY_REFUNDED" -> Tone(Amber100, Amber600)
    "REFUNDED" -> Tone(Neutral100, Neutral600)
    else -> Tone(Neutral100, Neutral600)
}

fun paymentRequestStatusLabel(status: String): String = when (status) {
    "SENT" -> "Awaiting guest payment"
    "PROOF_SUBMITTED" -> "Proof attached — confirm receipt"
    "RECEIVED" -> "Money received — awaiting photo"
    "COMPLETED" -> "Completed"
    "CANCELLED" -> "Cancelled"
    else -> status.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
}

fun paymentRequestStatusTone(status: String): Tone = when (status) {
    "SENT" -> Tone(Warning100, Warning600)
    "PROOF_SUBMITTED" -> Tone(Amber100, Amber600)
    "RECEIVED" -> Tone(Success100, Success600)
    "COMPLETED" -> Tone(Neutral100, Neutral600)
    "CANCELLED" -> Tone(Danger100, Danger600)
    else -> Tone(Neutral100, Neutral600)
}

@Composable
fun BrandTopBar(
    title: String,
    subtitle: String? = null,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Surface(color = BrandDark, contentColor = Color.White) {
        Column(Modifier.fillMaxWidth().statusBarsPadding()) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 58.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (onBack != null) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                } else {
                    Spacer(Modifier.width(10.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "AUREVIA",
                        color = BrandGold,
                        style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 3.sp, fontWeight = FontWeight.Bold),
                        maxLines = 1,
                    )
                    Text(
                        text = title,
                        color = Color.White,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (!subtitle.isNullOrBlank()) {
                        Text(
                            text = subtitle,
                            color = OnDarkMuted,
                            style = MaterialTheme.typography.labelSmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, content = actions)
                Spacer(Modifier.width(4.dp))
            }
        }
    }
}

@Composable
fun StatusPill(text: String, tone: Tone, modifier: Modifier = Modifier) {
    Surface(modifier = modifier, color = tone.container, contentColor = tone.content, shape = RoundedCornerShape(50)) {
        Text(
            text = text,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

@Composable
fun SectionCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        color = SurfaceLight,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, OutlineLight),
    ) {
        Column(Modifier.padding(16.dp)) {
            if (title != null) {
                Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = BrandText)
                    trailing?.invoke()
                }
            }
            content()
        }
    }
}

@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
    containerColor: Color = BrandDark,
    contentColor: Color = Color.White,
) {
    Button(
        onClick = onClick,
        enabled = enabled && !loading,
        modifier = modifier.heightIn(min = 48.dp),
        shape = RoundedCornerShape(12.dp),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 10.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = containerColor,
            contentColor = contentColor,
            disabledContainerColor = BrandWarm2,
            disabledContentColor = BrandMuted,
        ),
    ) {
        if (loading) {
            CircularProgressIndicator(Modifier.size(18.dp), color = contentColor, strokeWidth = 2.dp)
            Spacer(Modifier.width(8.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun SecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
    contentColor: Color = BrandText,
    borderColor: Color = OutlineLight,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled && !loading,
        modifier = modifier.heightIn(min = 48.dp),
        shape = RoundedCornerShape(12.dp),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        border = BorderStroke(1.dp, if (enabled) borderColor else OutlineLight),
        colors = ButtonDefaults.outlinedButtonColors(
            contentColor = contentColor,
            disabledContentColor = BrandMuted,
            containerColor = SurfaceLight,
        ),
    ) {
        if (loading) {
            CircularProgressIndicator(Modifier.size(18.dp), color = contentColor, strokeWidth = 2.dp)
            Spacer(Modifier.width(8.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun AppTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    error: String? = null,
    singleLine: Boolean = true,
    leadingIcon: ImageVector? = null,
    trailingIcon: (@Composable () -> Unit)? = null,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    enabled: Boolean = true,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    minLines: Int = 1,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.fillMaxWidth(),
        enabled = enabled,
        label = { Text(label) },
        placeholder = placeholder?.let { { Text(it, color = BrandMuted.copy(alpha = 0.7f)) } },
        isError = error != null,
        supportingText = error?.let { { Text(it) } },
        singleLine = singleLine,
        minLines = minLines,
        maxLines = if (singleLine) 1 else minLines + 3,
        leadingIcon = leadingIcon?.let { { Icon(it, contentDescription = null, modifier = Modifier.size(20.dp)) } },
        trailingIcon = trailingIcon,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        visualTransformation = visualTransformation,
        shape = RoundedCornerShape(12.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = BrandDark,
            unfocusedBorderColor = OutlineLight,
            focusedLabelColor = BrandDark,
            unfocusedLabelColor = BrandMuted,
            cursorColor = BrandDark,
            focusedContainerColor = Color.White,
            unfocusedContainerColor = Color.White,
            disabledContainerColor = BrandWarm2,
            errorBorderColor = Danger600,
        ),
    )
}

val AmountKeyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal)
val EmailKeyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email)
val NumberKeyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)

@Composable
fun QtyStepper(
    value: Int,
    onChange: (Int) -> Unit,
    modifier: Modifier = Modifier,
    min: Int = 1,
    max: Int = 99,
    enabled: Boolean = true,
) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        Surface(
            shape = CircleShape,
            color = if (enabled && value > min) BrandDark else BrandWarm2,
            contentColor = if (enabled && value > min) Color.White else BrandMuted,
        ) {
            IconButton(onClick = { if (value > min) onChange(value - 1) }, enabled = enabled && value > min, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Outlined.Remove, contentDescription = "Decrease quantity", modifier = Modifier.size(18.dp))
            }
        }
        Text(
            text = value.toString(),
            modifier = Modifier.width(40.dp),
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.titleMedium,
            color = BrandText,
        )
        Surface(
            shape = CircleShape,
            color = if (enabled && value < max) BrandDark else BrandWarm2,
            contentColor = if (enabled && value < max) Color.White else BrandMuted,
        ) {
            IconButton(onClick = { if (value < max) onChange(value + 1) }, enabled = enabled && value < max, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Outlined.Add, contentDescription = "Increase quantity", modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
fun LoadingState(text: String = "Loading…", modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        CircularProgressIndicator(color = BrandDark, strokeWidth = 3.dp)
        Spacer(Modifier.width(8.dp))
        Text(text, modifier = Modifier.padding(top = 12.dp), color = BrandMuted, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun ErrorState(
    message: String,
    modifier: Modifier = Modifier,
    title: String = "Something went wrong",
    onRetry: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = Danger600, modifier = Modifier.size(44.dp))
        Text(title, modifier = Modifier.padding(top = 10.dp), style = MaterialTheme.typography.titleMedium, color = BrandText, textAlign = TextAlign.Center)
        Text(
            message,
            modifier = Modifier.padding(top = 6.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = BrandMuted,
            textAlign = TextAlign.Center,
        )
        if (onRetry != null) {
            Spacer(Modifier.size(16.dp))
            PrimaryButton(text = "Try again", onClick = onRetry)
        }
    }
}

@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    message: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.size(64.dp).background(BrandWarm2, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = BrandDark, modifier = Modifier.size(30.dp))
        }
        Text(title, modifier = Modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleMedium, color = BrandText, textAlign = TextAlign.Center)
        Text(
            message,
            modifier = Modifier.padding(top = 6.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = BrandMuted,
            textAlign = TextAlign.Center,
        )
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.size(16.dp))
            PrimaryButton(text = actionLabel, onClick = onAction)
        }
    }
}

/** Shown when data on screen came from the offline cache instead of a live server response. */
@Composable
fun OfflineNotice(cachedAt: Long?, modifier: Modifier = Modifier) {
    Surface(modifier = modifier.fillMaxWidth(), color = Warning100, contentColor = Warning600) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.CloudOff, contentDescription = null, modifier = Modifier.size(17.dp))
            Spacer(Modifier.width(8.dp))
            Text(
                text = if (cachedAt != null && cachedAt > 0) {
                    "Offline — showing saved data from ${TimeFmt.clock(cachedAt)}"
                } else {
                    "Offline — showing saved data"
                },
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

@Composable
fun Banner(
    text: String,
    tone: Tone,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Surface(modifier = modifier.fillMaxWidth(), color = tone.container, contentColor = tone.content, shape = RoundedCornerShape(12.dp)) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            if (actionLabel != null && onAction != null) {
                Spacer(Modifier.width(8.dp))
                Text(
                    text = actionLabel,
                    modifier = Modifier
                        .clickable(onClick = onAction)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
fun AmountRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    bold: Boolean = false,
    valueColor: Color = BrandText,
    labelColor: Color = BrandMuted,
) {
    Row(modifier = modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = label,
            modifier = Modifier.weight(1f),
            style = if (bold) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium,
            color = if (bold) BrandText else labelColor,
        )
        Text(
            text = value,
            style = if (bold) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium,
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium,
            color = valueColor,
        )
    }
}

@Composable
fun PillChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    badge: String? = null,
    enabled: Boolean = true,
) {
    Surface(
        modifier = modifier.clickable(enabled = enabled, onClick = onClick),
        color = if (selected) BrandDark else SurfaceLight,
        contentColor = if (selected) Color.White else BrandText,
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, if (selected) BrandDark else OutlineLight),
    ) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(text, style = MaterialTheme.typography.labelLarge, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, maxLines = 1)
            if (!badge.isNullOrBlank()) {
                Spacer(Modifier.width(5.dp))
                Text(
                    badge,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (selected) BrandGold else BrandMuted,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
fun FullScreenLoading(title: String) {
    Box(Modifier.fillMaxSize().background(com.aurevia.app.ui.theme.BrandWarm), contentAlignment = Alignment.Center) {
        LoadingState(title)
    }
}
