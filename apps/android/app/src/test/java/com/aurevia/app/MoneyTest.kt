package com.aurevia.app

import com.aurevia.app.core.money.Money
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MoneyTest {
    @Test fun formatsMinorUnitsWithGroupingAndCurrency() {
        assertEquals("1,234.50 ETB", Money.format(123450))
        assertEquals("1,234.50 USD", Money.format(123450, "USD"))
        assertEquals("0.00 ETB", Money.format(0))
        assertEquals("0.05 ETB", Money.format(5))
        assertEquals("0.99 ETB", Money.format(99))
        assertEquals("1,000,000.00 ETB", Money.format(100_000_000))
        assertEquals("-856.00 ETB", Money.format(-85_600))
    }

    @Test fun formatsPlainAndSigned() {
        assertEquals("1,234.50", Money.formatPlain(123_450))
        assertEquals("-856.00", Money.formatPlain(-85_600))
        assertEquals("0.00", Money.formatPlain(0))
        assertEquals("+12.00", Money.formatSigned(1_200))
        assertEquals("-856.00", Money.formatSigned(-85_600))
        assertEquals("0.00", Money.formatSigned(0))
    }

    @Test fun parsesDecimalInputWithoutFloats() {
        assertEquals(20_700L, Money.parseToMinor("207"))
        assertEquals(20_750L, Money.parseToMinor("207.5"))
        assertEquals(20_750L, Money.parseToMinor("207.50"))
        assertEquals(123_450L, Money.parseToMinor("1,234.50"))
        assertEquals(0L, Money.parseToMinor("0"))
        assertEquals(1_230L, Money.parseToMinor(" 12.30 "))
        assertEquals(1_000_000_000L, Money.parseToMinor("10000000"))
    }

    @Test fun rejectsInvalidAmounts() {
        assertNull(Money.parseToMinor(""))
        assertNull(Money.parseToMinor("   "))
        assertNull(Money.parseToMinor("abc"))
        assertNull(Money.parseToMinor("-5"))
        assertNull(Money.parseToMinor("1.234"))
        assertNull(Money.parseToMinor("1.2.3"))
        assertNull(Money.parseToMinor(".50"))
        assertNull(Money.parseToMinor("100000001"))
        assertNull(Money.parseToMinor("10000001"))
    }

    @Test fun appliesBasisPointsRoundingHalfUp() {
        assertEquals(0L, Money.applyBps(20_700, 0))
        assertEquals(0L, Money.applyBps(0, 1500))
        assertEquals(0L, Money.applyBps(-500, 1500))
        assertEquals(3_105L, Money.applyBps(20_700, 1500))
        assertEquals(7_590L, Money.applyBps(50_600, 1500))
        // 1 * 50% = 0.5 -> rounds half up to 1
        assertEquals(1L, Money.applyBps(1, 5000))
        // 1 * 1500bps = 0.15 -> rounds down to 0
        assertEquals(0L, Money.applyBps(1, 1500))
    }

    @Test fun formatsBasisPointsAsPercent() {
        assertEquals("0%", Money.formatBps(0))
        assertEquals("15%", Money.formatBps(1500))
        assertEquals("7.5%", Money.formatBps(750))
        assertEquals("12.5%", Money.formatBps(1250))
        assertEquals("0.05%", Money.formatBps(5))
        assertEquals("100%", Money.formatBps(10_000))
    }
}
