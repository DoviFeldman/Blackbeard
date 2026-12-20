package app.gpsmaps

import android.content.Context
import android.content.SharedPreferences

/** Small wrapper around SharedPreferences for app settings and the last GPS fix. */
class Prefs(context: Context) {
    private val sp: SharedPreferences =
        context.applicationContext.getSharedPreferences("gpsmaps", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = sp.getString("serverUrl", "") ?: ""
        set(v) = sp.edit().putString("serverUrl", normalizeUrl(v)).apply()

    var searchUrl: String
        get() = sp.getString("searchUrl", "") ?: ""
        set(v) = sp.edit().putString("searchUrl", v.trim()).apply()

    var searchType: String
        get() = sp.getString("searchType", "photon") ?: "photon"
        set(v) = sp.edit().putString("searchType", v).apply()

    var mapSource: String
        get() = sp.getString("mapSource", "auto") ?: "auto"
        set(v) = sp.edit().putString("mapSource", v).apply()

    var units: String
        get() = sp.getString("units", "auto") ?: "auto"
        set(v) = sp.edit().putString("units", v).apply()

    var offlineUrl: String
        get() = sp.getString("offlineUrl", "") ?: ""
        set(v) = sp.edit().putString("offlineUrl", v.trim()).apply()

    var backgroundGps: Boolean
        get() = sp.getBoolean("backgroundGps", false)
        set(v) = sp.edit().putBoolean("backgroundGps", v).apply()

    var downloadId: Long
        get() = sp.getLong("downloadId", -1L)
        set(v) = sp.edit().putLong("downloadId", v).apply()

    /** Bumped whenever settings change so MainActivity knows to reload the web app. */
    var configVersion: Int
        get() = sp.getInt("configVersion", 0)
        set(v) = sp.edit().putInt("configVersion", v).apply()

    /** URL to download the offline PMTiles from (explicit, or derived from the server URL). */
    fun effectiveOfflineUrl(): String =
        offlineUrl.ifBlank { if (serverUrl.isBlank()) "" else "$serverUrl/tiles/region.pmtiles" }

    fun saveFix(f: GpsTracker.Fix) {
        sp.edit()
            .putString("fixLat", f.lat.toString())
            .putString("fixLon", f.lon.toString())
            .putFloat("fixAcc", f.accuracy)
            .putInt("fixSats", f.satsUsed)
            .putInt("fixSatsVisible", f.satsVisible)
            .putLong("fixTime", f.time)
            .apply()
    }

    fun lastFix(): GpsTracker.Fix? {
        val lat = sp.getString("fixLat", null)?.toDoubleOrNull() ?: return null
        val lon = sp.getString("fixLon", null)?.toDoubleOrNull() ?: return null
        return GpsTracker.Fix(
            lat = lat, lon = lon,
            accuracy = sp.getFloat("fixAcc", 0f),
            bearing = 0f, speed = 0f, altitude = 0.0,
            time = sp.getLong("fixTime", 0L),
            satsUsed = sp.getInt("fixSats", 0),
            satsVisible = sp.getInt("fixSatsVisible", 0)
        )
    }

    companion object {
        fun normalizeUrl(raw: String): String {
            var u = raw.trim().trimEnd('/')
            if (u.isNotEmpty() && !u.startsWith("http://") && !u.startsWith("https://")) u = "http://$u"
            return u
        }
    }
}
