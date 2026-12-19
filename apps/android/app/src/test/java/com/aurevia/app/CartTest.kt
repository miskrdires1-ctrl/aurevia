package com.aurevia.app

import com.aurevia.app.domain.CartCalculator
import com.aurevia.app.domain.CartLine
import com.aurevia.app.domain.CartModifier
import org.junit.Assert.assertEquals
import org.junit.Test

class CartTest {
    private fun line(
        key: String,
        price: Long,
        qty: Int,
        taxBps: Int = 1500,
        modifiers: List<CartModifier> = emptyList(),
    ) = CartLine(
        key = key,
        menuItemId = key,
        name = key,
        variantId = null,
        variantName = null,
        unitPriceMinor = price,
        quantity = qty,
        modifiers = modifiers,
        specialInstructions = null,
        taxRateBps = taxBps,
    )

    @Test fun lineSubtotalIncludesModifiers() {
        val l = line("a", 20_700, 2, modifiers = listOf(CartModifier("m1", "Extra berbere", "Add-ons", 1_500)))
        assertEquals(22_200L, l.effectiveUnitMinor)
        assertEquals(44_400L, l.lineSubtotalMinor)
        assertEquals("Extra berbere", l.modifiersText)
    }

    @Test fun estimateMatchesBillDetailFixture() {
        // Chechebsa qty 1 @ 207.00 + Firfir qty 2 @ 253.00 = 713.00 subtotal, 15% tax = 106.95
        val lines = listOf(line("chechebsa", 20_700, 1), line("firfir", 25_300, 2))
        val est = CartCalculator.estimate(lines, serviceChargeBps = 0)
        assertEquals(3, est.itemCount)
        assertEquals(71_300L, est.subtotalMinor)
        assertEquals(0L, est.serviceChargeMinor)
        assertEquals(10_695L, est.taxMinor) // 3105 + 7590
        assertEquals(81_995L, est.totalMinor)
    }

    @Test fun estimateAppliesServiceChargeOnSubtotal() {
        val lines = listOf(line("chechebsa", 20_700, 1), line("firfir", 25_300, 2))
        val est = CartCalculator.estimate(lines, serviceChargeBps = 1000)
        assertEquals(7_130L, est.serviceChargeMinor)
        assertEquals(89_125L, est.totalMinor) // 71,300 + 7,130 service + 10,695 tax
    }

    @Test fun estimateHandlesEmptyCart() {
        val est = CartCalculator.estimate(emptyList(), 1000)
        assertEquals(0, est.itemCount)
        assertEquals(0L, est.subtotalMinor)
        assertEquals(0L, est.serviceChargeMinor)
        assertEquals(0L, est.taxMinor)
        assertEquals(0L, est.totalMinor)
    }

    @Test fun mixedTaxRatesAreComputedPerLine() {
        val lines = listOf(line("food", 10_000, 1, taxBps = 1500), line("drink", 10_000, 1, taxBps = 0))
        val est = CartCalculator.estimate(lines, 0)
        assertEquals(1_500L, est.taxMinor)
        assertEquals(21_500L, est.totalMinor)
    }
}
