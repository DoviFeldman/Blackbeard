package app.gpsmaps

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.util.concurrent.CopyOnWriteArraySet

/**
 * GPS-only location source built on android.location.LocationManager.
 *
 * Uses LocationManager.GPS_PROVIDER exclusively: no NETWORK_PROVIDER, no FUSED_PROVIDER,
 * no Google Play Services. Several "clients" (the activity, the foreground service) can
 * hold it open at the same time; GPS runs while at least one client is registered.
 */
object GpsTracker {
    private const val TAG = "GpsTracker"

    data class Fix(
        val lat: Double,
        val lon: Double,
        val accuracy: Float,
        val bearing: Float,
        val speed: Float,
        val altitude: Double,
        val time: Long,
        val satsUsed: Int,
        val satsVisible: Int
    )

    interface Listener {
        fun onFix(fix: Fix)
        fun onSatellites(used: Int, visible: Int) {}
        fun onProviderState(enabled: Boolean) {}
    }

    private val listeners = CopyOnWriteArraySet<Listener>()
    private val clients = mutableSetOf<String>()
    private var appContext: Context? = null
    private var running = false
    private val main = Handler(Looper.getMainLooper())

    @Volatile var lastFix: Fix? = null
        private set
    @Volatile var satsUsed = 0
        private set
    @Volatile var satsVisible = 0
        private set

    fun hasPermission(ctx: Context) =
        ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun isGpsEnabled(ctx: Context): Boolean {
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        return try { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) } catch (e: Exception) { false }
    }

    fun addListener(l: Listener) { listeners.add(l) }
    fun removeListener(l: Listener) { listeners.remove(l) }

    /** Start GPS for [client]. Returns false if permission is missing or there is no GPS provider. */
    @Synchronized
    fun start(ctx: Context, client: String): Boolean {
        appContext = ctx.applicationContext
        if (!hasPermission(ctx)) return false
        clients.add(client)
        if (!running) running = register(ctx.applicationContext)
        return running
    }

    @Synchronized
    fun stop(client: String) {
        clients.remove(client)
        if (clients.isEmpty() && running) {
            unregister()
            running = false
        }
    }

    @SuppressLint("MissingPermission")
    private fun register(ctx: Context): Boolean {
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        if (!lm.allProviders.contains(LocationManager.GPS_PROVIDER)) {
            Log.w(TAG, "device has no GPS provider")
            return false
        }
        return try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locationListener, Looper.getMainLooper())
            lm.registerGnssStatusCallback(gnssCallback, main)
            // Show the last GPS position immediately while waiting for a fresh fix.
            lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let { publish(it) }
            Log.i(TAG, "GPS_PROVIDER updates started")
            true
        } catch (e: SecurityException) {
            Log.e(TAG, "no permission", e); false
        } catch (e: IllegalArgumentException) {
            Log.e(TAG, "GPS provider unavailable", e); false
        }
    }

    private fun unregister() {
        val ctx = appContext ?: return
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        lm.removeUpdates(locationListener)
        lm.unregisterGnssStatusCallback(gnssCallback)
        Log.i(TAG, "GPS_PROVIDER updates stopped")
    }

    private fun publish(loc: Location) {
        // Fallback for satellites: some GPS drivers put the count in the extras.
        val extraSats = loc.extras?.getInt("satellites", 0) ?: 0
        val used = if (satsUsed > 0) satsUsed else extraSats
        val fix = Fix(
            lat = loc.latitude, lon = loc.longitude,
            accuracy = if (loc.hasAccuracy()) loc.accuracy else 0f,
            bearing = if (loc.hasBearing()) loc.bearing else 0f,
            speed = if (loc.hasSpeed()) loc.speed else 0f,
            altitude = if (loc.hasAltitude()) loc.altitude else 0.0,
            time = loc.time.takeIf { it > 0 } ?: System.currentTimeMillis(),
            satsUsed = used,
            satsVisible = maxOf(satsVisible, used)
        )
        lastFix = fix
        appContext?.let { ctx ->
            Prefs(ctx).saveFix(fix)
            GpsWidgetProvider.maybeUpdate(ctx, fix)
        }
        listeners.forEach { it.onFix(fix) }
    }

    // NOTE: all four methods are overridden on purpose. On API 28 LocationListener has no
    // default methods, so leaving one out would crash with AbstractMethodError.
    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) = publish(location)
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) { listeners.forEach { it.onProviderState(true) } }
        override fun onProviderDisabled(provider: String) { listeners.forEach { it.onProviderState(false) } }
    }

    private val gnssCallback = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var used = 0
            for (i in 0 until status.satelliteCount) if (status.usedInFix(i)) used++
            satsUsed = used
            satsVisible = status.satelliteCount
            listeners.forEach { it.onSatellites(used, status.satelliteCount) }
        }
        override fun onStopped() { satsUsed = 0; satsVisible = 0 }
    }

    /**
     * Ask the GPS driver to download predicted-orbit assistance data (Qualcomm XTRA /
     * Broadcom LTO, "PSDS" on Android 11+) and to sync time. This goes from the GPS HAL
     * to the chip vendor's servers configured in gps.conf - not through Google Play Services.
     * Same as "Inject XTRA/time" in the open-source GPSTest app. Helps the first fix a lot.
     */
    fun injectAssistData(ctx: Context): Boolean {
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        var ok = false
        for (cmd in listOf("force_xtra_injection", "force_psds_injection", "force_time_injection")) {
            ok = try { lm.sendExtraCommand(LocationManager.GPS_PROVIDER, cmd, null) || ok } catch (e: Exception) { ok }
        }
        Log.i(TAG, "assistance data injection requested: $ok")
        return ok
    }

    /** Age of a fix in seconds (wall clock). */
    fun ageSeconds(fix: Fix): Long = ((System.currentTimeMillis() - fix.time) / 1000).coerceAtLeast(0)
}
