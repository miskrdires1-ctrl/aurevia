package com.aurevia.app.ui.order

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.aurevia.app.core.money.Money
import com.aurevia.app.data.remote.MenuItemDto
import com.aurevia.app.data.remote.MenuVariantDto
import com.aurevia.app.data.remote.ModifierDto
import com.aurevia.app.data.remote.ModifierGroupDto
import com.aurevia.app.domain.CartModifier
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.QtyStepper
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.theme.Amber100
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.SurfaceLight

data class ItemSelection(
    val variant: MenuVariantDto?,
    val modifiers: List<CartModifier>,
    val modifierIds: List<String>,
    val quantity: Int,
    val instructions: String?,
)

/** Variant price rule mirrored from the server: explicit variant price, else base price + delta. */
fun variantPriceMinor(item: MenuItemDto, variant: MenuVariantDto): Long =
    variant.priceMinor ?: (item.basePriceMinor + variant.priceDeltaMinor)

fun activeVariants(item: MenuItemDto): List<MenuVariantDto> =
    item.variants.filter { it.isActive }.sortedBy { it.sortOrder }

fun itemFromPriceMinor(item: MenuItemDto): Long {
    val variants = activeVariants(item)
    return if (variants.isEmpty()) item.basePriceMinor else variants.minOf { variantPriceMinor(item, it) }
}

fun activeModifierGroups(item: MenuItemDto): List<ModifierGroupDto> =
    item.modifierGroups
        .filter { it.group.isActive && it.group.modifiers.any { m -> m.isActive } }
        .sortedBy { it.sortOrder }
        .map { it.group.copy(modifiers = it.group.modifiers.filter { m -> m.isActive }.sortedBy { m -> m.sortOrder }) }

fun groupMin(group: ModifierGroupDto): Int = if (group.isRequired) maxOf(group.minSelections, 1) else group.minSelections

fun groupMax(group: ModifierGroupDto): Int =
    if (group.selectionType == "SINGLE") 1 else (group.maxSelections ?: group.modifiers.size).coerceAtLeast(groupMin(group))

private fun initialSelection(groups: List<ModifierGroupDto>): Map<String, Set<String>> {
    val map = mutableMapOf<String, Set<String>>()
    groups.forEach { g ->
        val max = groupMax(g)
        val defaults = g.modifiers.filter { it.isDefault }.take(max).map { it.id }.toSet()
        if (defaults.isNotEmpty()) map[g.id] = defaults
    }
    return map
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemConfiguratorSheet(
    item: MenuItemDto,
    currency: String,
    onDismiss: () -> Unit,
    onAdd: (ItemSelection) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val variants = remember(item.id) { activeVariants(item) }
    val groups = remember(item.id) { activeModifierGroups(item) }
    var variantId by remember(item.id) { mutableStateOf(variants.firstOrNull { it.isDefault }?.id ?: variants.singleOrNull()?.id) }
    var selected by remember(item.id) { mutableStateOf(initialSelection(groups)) }
    var qty by remember(item.id) { mutableStateOf(1) }
    var instructions by remember(item.id) { mutableStateOf("") }

    val variant = variants.firstOrNull { it.id == variantId }
    val chosenModifiers: List<Pair<ModifierGroupDto, ModifierDto>> = groups.flatMap { g ->
        val ids = selected[g.id].orEmpty()
        g.modifiers.filter { it.id in ids }.map { g to it }
    }
    val base = variant?.let { variantPriceMinor(item, it) } ?: item.basePriceMinor
    val unitPrice = base + chosenModifiers.sumOf { it.second.priceDeltaMinor }
    val total = unitPrice * qty

    val problems = buildList {
        if (variants.isNotEmpty() && variant == null) add("Choose a ${item.name} option to continue.")
        groups.forEach { g ->
            val count = selected[g.id].orEmpty().size
            val min = groupMin(g)
            if (count < min) {
                add("${g.name}: choose ${if (min == groupMax(g)) "$min" else "at least $min"}.")
            }
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = SurfaceLight) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 16.dp)
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Text(item.name, style = MaterialTheme.typography.headlineSmall, color = BrandText)
            if (!item.description.isNullOrBlank()) {
                Text(item.description ?: "", style = MaterialTheme.typography.bodyMedium, color = BrandMuted, modifier = Modifier.padding(top = 4.dp))
            }
            Spacer(Modifier.height(4.dp))
            Text(
                if (variants.isEmpty()) Money.format(item.basePriceMinor, currency) else "From ${Money.format(itemFromPriceMinor(item), currency)}",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = BrandText,
            )

            if (variants.isNotEmpty()) {
                Spacer(Modifier.height(16.dp))
                Text("Choose an option *", style = MaterialTheme.typography.titleSmall, color = BrandText, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                variants.forEach { v ->
                    val isSelected = variantId == v.id
                    ChoiceRow(
                        selected = isSelected,
                        multi = false,
                        title = v.name,
                        trailing = Money.format(variantPriceMinor(item, v), currency),
                        onClick = { variantId = v.id },
                    )
                }
            }

            groups.forEach { g ->
                Spacer(Modifier.height(14.dp))
                val min = groupMin(g)
                val max = groupMax(g)
                val count = selected[g.id].orEmpty().size
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(g.name, style = MaterialTheme.typography.titleSmall, color = BrandText, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    Text(
                        text = buildString {
                            if (min > 0) append("Required · ") else append("Optional · ")
                            append(
                                when {
                                    min == max && min > 0 -> "choose $min"
                                    max == 1 -> "choose 1"
                                    else -> "choose up to $max"
                                },
                            )
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = if (count < min) Amber600 else BrandMuted,
                        fontWeight = if (count < min) FontWeight.SemiBold else FontWeight.Normal,
                    )
                }
                Spacer(Modifier.height(4.dp))
                g.modifiers.forEach { m ->
                    val isSelected = m.id in selected[g.id].orEmpty()
                    ChoiceRow(
                        selected = isSelected,
                        multi = g.selectionType != "SINGLE",
                        title = m.name,
                        trailing = if (m.priceDeltaMinor > 0) "+${Money.format(m.priceDeltaMinor, currency)}" else null,
                        onClick = {
                            val current = selected[g.id].orEmpty()
                            val next = when {
                                g.selectionType == "SINGLE" -> if (isSelected) emptySet() else setOf(m.id)
                                isSelected -> current - m.id
                                current.size >= max -> current // limit reached: ignore extra picks
                                else -> current + m.id
                            }
                            selected = selected + (g.id to next)
                        },
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Quantity", style = MaterialTheme.typography.titleSmall, color = BrandText, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                QtyStepper(value = qty, onChange = { qty = it }, min = 1, max = 99)
            }

            Spacer(Modifier.height(12.dp))
            AppTextField(
                value = instructions,
                onValueChange = { if (it.length <= 240) instructions = it },
                label = "Special instructions (optional)",
                placeholder = "e.g. No onions, extra spicy",
                singleLine = false,
                minLines = 2,
            )
            Text(
                "${instructions.length}/240",
                style = MaterialTheme.typography.labelSmall,
                color = BrandMuted,
                modifier = Modifier.padding(top = 2.dp),
            )

            if (problems.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Banner(
                    text = problems.joinToString("\n"),
                    tone = Tone(Amber100, Amber600),
                )
            }

            Spacer(Modifier.height(14.dp))
            PrimaryButton(
                text = "Add to order · ${Money.format(total, currency)}",
                onClick = {
                    onAdd(
                        ItemSelection(
                            variant = variant,
                            modifiers = chosenModifiers.map { (g, m) -> CartModifier(m.id, m.name, g.name, m.priceDeltaMinor) },
                            modifierIds = chosenModifiers.map { it.second.id },
                            quantity = qty,
                            instructions = instructions.trim().ifBlank { null },
                        ),
                    )
                },
                enabled = problems.isEmpty(),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(text = "Cancel", onClick = onDismiss, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun ChoiceRow(
    selected: Boolean,
    multi: Boolean,
    title: String,
    trailing: String?,
    onClick: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable(onClick = onClick),
        color = if (selected) BrandWarm else SurfaceLight,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, if (selected) BrandDark else OutlineLight),
    ) {
        Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (multi) {
                Checkbox(
                    checked = selected,
                    onCheckedChange = null,
                    colors = CheckboxDefaults.colors(checkedColor = BrandDark, uncheckedColor = BrandMuted),
                )
            } else {
                RadioButton(
                    selected = selected,
                    onClick = null,
                    colors = RadioButtonDefaults.colors(selectedColor = BrandDark, unselectedColor = BrandMuted),
                )
            }
            Spacer(Modifier.width(6.dp))
            Text(title, style = MaterialTheme.typography.bodyMedium, color = BrandText, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
            if (trailing != null) {
                Spacer(Modifier.width(8.dp))
                Text(trailing, style = MaterialTheme.typography.labelLarge, color = if (selected) BrandText else BrandMuted, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
fun HorizontalRule(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(OutlineLight))
}
