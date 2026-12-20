package app.gpsmaps

import java.util.Locale

object Format {
    fun latLon(f: GpsTracker.Fix): String = String.format(Locale.US, "%.5f, %.5f", f.lat, f.lon)

    fun details(f: GpsTracker.Fix): String {
        val sats = if (f.satsUsed > 0) "${f.satsUsed} sats" else "${f.satsVisible} sats seen"
        return String.format(Locale.US, "±%.0f m · %s", f.accuracy, sats)
    }

    fun age(seconds: Long): String = when {
        seconds < 5 -> "now"
        seconds < 60 -> "${seconds}s ago"
        seconds < 3600 -> "${seconds / 60} min ago"
        seconds < 86400 -> "${seconds / 3600} h ago"
        else -> "${seconds / 86400} d ago"
    }

    fun bytes(n: Long): String = when {
        n >= 1L shl 30 -> String.format(Locale.US, "%.1f GB", n / 1073741824.0)
        n >= 1L shl 20 -> String.format(Locale.US, "%.0f MB", n / 1048576.0)
        else -> String.format(Locale.US, "%.0f KB", n / 1024.0)
    }
}
