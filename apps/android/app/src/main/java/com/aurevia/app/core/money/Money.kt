package com.aurevia.app.core.money

/**
 * Integer-minor-unit money helpers. No floating point is used anywhere:
 * user input is parsed digit by digit into santim (1 ETB = 100 santim).
 */
object Money {
    const val MAX_MINOR = 1_000_000_000L

    /** 123450 -> "1,234.50 ETB" */
    fun format(minor: Long, currency: String = "ETB"): String = "${formatPlain(minor)} $currency"

    /** 123450 -> "1,234.50", -85600 -> "-856.00" */
    fun formatPlain(minor: Long): String {
        val negative = minor < 0
        val abs = if (minor == Long.MIN_VALUE) Long.MAX_VALUE else kotlin.math.abs(minor)
        val whole = abs / 100
        val frac = (abs % 100).toString().padStart(2, '0')
        val grouped = whole.toString().reversed().chunked(3).joinToString(",").reversed()
        return "${if (negative) "-" else ""}$grouped.$frac"
    }

    /** Signed display for variances, e.g. +12.00 / -856.00. */
    fun formatSigned(minor: Long): String = (if (minor > 0) "+" else "") + formatPlain(minor)

    /**
     * Parses a decimal amount typed by a user into minor units without floats.
     * Accepts forms like "207", "207.5", "207.50", "1,234.50". Returns null when invalid,
     * negative, has more than 2 decimals, or exceeds [MAX_MINOR].
     */
    fun parseToMinor(input: String): Long? {
        val cleaned = input.trim().replace(",", "").replace(" ", "")
        if (cleaned.isEmpty()) return null
        if (!Regex("^\\d{1,10}(\\.\\d{1,2})?$").matches(cleaned)) return null
        val dot = cleaned.indexOf('.')
        val wholePart = if (dot >= 0) cleaned.substring(0, dot) else cleaned
        val fracPart = if (dot >= 0) cleaned.substring(dot + 1).padEnd(2, '0') else "00"
        val whole = wholePart.toLongOrNull() ?: return null
        if (whole > MAX_MINOR / 100) return null
        val minor = whole * 100 + (fracPart.toLongOrNull() ?: return null)
        return if (minor in 0..MAX_MINOR) minor else null
    }

    /** Multiply minor units by basis points, rounding half up — mirrors the server's applyBps. */
    fun applyBps(minor: Long, bps: Int): Long {
        if (minor <= 0 || bps <= 0) return 0
        return (minor * bps + 5000) / 10000
    }

    /** 1500 -> "15%", 750 -> "7.5%" */
    fun formatBps(bps: Int): String {
        if (bps <= 0) return "0%"
        val whole = bps / 100
        val frac = bps % 100
        return if (frac == 0) "$whole%" else "$whole.${frac.toString().padStart(2, '0').trimEnd('0')}%"
    }
}
