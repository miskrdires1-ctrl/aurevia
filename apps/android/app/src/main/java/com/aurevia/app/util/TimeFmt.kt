package com.aurevia.app.util

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Timestamp helpers. Uses SimpleDateFormat (java.time needs desugaring below API 26). */
object TimeFmt {
    private val isoPatterns = listOf(
        "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
        "yyyy-MM-dd'T'HH:mm:ssXXX",
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
    )

    fun parseMillis(iso: String?): Long? {
        if (iso.isNullOrBlank()) return null
        for (pattern in isoPatterns) {
            try {
                val sdf = SimpleDateFormat(pattern, Locale.US)
                sdf.timeZone = TimeZone.getTimeZone("UTC")
                val parsed = sdf.parse(iso) ?: continue
                return parsed.time
            } catch (_: Exception) {
                // try the next pattern
            }
        }
        return null
    }

    fun clock(millis: Long): String = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(millis))

    fun clock(iso: String?): String = parseMillis(iso)?.let(::clock) ?: "—"

    fun dateTime(iso: String?): String =
        parseMillis(iso)?.let { SimpleDateFormat("d MMM · HH:mm", Locale.getDefault()).format(Date(it)) } ?: "—"

    fun full(iso: String?): String =
        parseMillis(iso)?.let { SimpleDateFormat("d MMM yyyy · HH:mm", Locale.getDefault()).format(Date(it)) } ?: "—"

    /** "just now", "4 min ago", "2 h 10 min ago", "3 d ago". */
    fun ago(iso: String?, now: Long = System.currentTimeMillis()): String {
        val t = parseMillis(iso) ?: return "—"
        val diff = (now - t).coerceAtLeast(0)
        val mins = diff / 60_000
        val hours = diff / 3_600_000
        val days = diff / 86_400_000
        return when {
            mins < 1 -> "just now"
            mins < 60 -> "$mins min ago"
            hours < 24 -> if (mins % 60 == 0L) "$hours h ago" else "$hours h ${mins % 60} min ago"
            else -> "$days d ago"
        }
    }

    /** Whole minutes elapsed since [iso]; null when unparseable. */
    fun minutesSince(iso: String?, now: Long = System.currentTimeMillis()): Long? {
        val t = parseMillis(iso) ?: return null
        return ((now - t) / 60_000).coerceAtLeast(0)
    }

    /** True when [iso] is in the past. */
    fun isPast(iso: String?, now: Long = System.currentTimeMillis()): Boolean {
        val t = parseMillis(iso) ?: return false
        return t < now
    }

    /** Minutes until [iso]; negative when overdue. */
    fun minutesUntil(iso: String?, now: Long = System.currentTimeMillis()): Long? {
        val t = parseMillis(iso) ?: return null
        return (t - now) / 60_000
    }
}
