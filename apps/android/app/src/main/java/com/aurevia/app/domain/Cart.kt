package com.aurevia.app.domain

import com.aurevia.app.core.money.Money

data class CartModifier(
    val id: String,
    val name: String,
    val groupName: String,
    val priceDeltaMinor: Long,
)

data class CartLine(
    val key: String,
    val menuItemId: String,
    val name: String,
    val variantId: String?,
    val variantName: String?,
    /** Variant price (absolute) or base price — excludes modifiers. Mirrors server pricing.ts. */
    val unitPriceMinor: Long,
    val quantity: Int,
    val modifiers: List<CartModifier>,
    val specialInstructions: String?,
    val taxRateBps: Int,
) {
    val effectiveUnitMinor: Long get() = unitPriceMinor + modifiers.sumOf { it.priceDeltaMinor }
    val lineSubtotalMinor: Long get() = effectiveUnitMinor * quantity
    val modifiersText: String? get() = modifiers.takeIf { it.isNotEmpty() }?.joinToString(", ") { it.name }

    /** Line total with tax (estimate only — the server recalculates authoritatively). */
    val estimatedLineTotalMinor: Long get() = lineSubtotalMinor + Money.applyBps(lineSubtotalMinor, taxRateBps)
}

data class CartEstimate(
    val itemCount: Int,
    val subtotalMinor: Long,
    val serviceChargeMinor: Long,
    val taxMinor: Long,
    val totalMinor: Long,
)

/**
 * Client-side estimate shown while composing an order. The server recalculates every amount
 * from the tenant's live menu when the order is submitted, so this is labelled "estimated" in the UI.
 */
object CartCalculator {
    fun estimate(lines: List<CartLine>, serviceChargeBps: Int): CartEstimate {
        val subtotal = lines.sumOf { it.lineSubtotalMinor }
        val service = Money.applyBps(subtotal, serviceChargeBps)
        val tax = lines.sumOf { Money.applyBps(it.lineSubtotalMinor, it.taxRateBps) }
        return CartEstimate(
            itemCount = lines.sumOf { it.quantity },
            subtotalMinor = subtotal,
            serviceChargeMinor = service,
            taxMinor = tax,
            totalMinor = subtotal + service + tax,
        )
    }
}
