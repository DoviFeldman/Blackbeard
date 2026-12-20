package app.gpsmaps

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

/**
 * Exposed to the web app as window.AndroidBridge.
 * - getConfig(): server URLs etc. from the native Settings screen
 * - hasOfflineMap()/readRange(): byte-range access to the downloaded PMTiles file
 *   (the web app wraps this in a pmtiles.js Source, so no HTTP server is needed)
 * Location is pushed the other way: MainActivity calls window.gpsMaps.setLocation(...).
 */
class WebBridge(private val activity: Activity, private val onReady: () -> Unit) {
    private val prefs = Prefs(activity)
    private var raf: RandomAccessFile? = null
    private var rafFile: File? = null

    @JavascriptInterface
    fun getConfig(): String {
        val o = JSONObject()
        val server = prefs.serverUrl
        if (server.isNotBlank()) {
            o.put("routerUrl", "$server/api")
            o.put("pmtilesUrl", "$server/tiles/region.pmtiles")
        }
        if (prefs.searchUrl.isNotBlank()) o.put("searchUrl", prefs.searchUrl)
        o.put("searchType", prefs.searchType)
        o.put("mapSource", prefs.mapSource)
        o.put("units", prefs.units)
        o.put("native", true)
        // Emulator GPU emulation + old WebView: WebGL renders but is not composited on
        // screen; the web app then mirrors the map into a 2D canvas (see app.js).
        o.put("canvasMirror", isEmulator())
        return o.toString()
    }

    private fun isEmulator(): Boolean =
        Build.FINGERPRINT.startsWith("generic") || Build.FINGERPRINT.contains("emulator") ||
            Build.MODEL.contains("Android SDK built for") || Build.PRODUCT.startsWith("sdk") ||
            Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish"

    @JavascriptInterface
    fun hasOfflineMap(): Boolean = OfflineMaps.file(activity).let { it.isFile && it.length() > 0 }

    /** Returns [length] bytes at [offset] of the offline PMTiles file, Base64-encoded (null on error). */
    @JavascriptInterface
    @Synchronized
    fun readRange(offset: Double, length: Int): String? {
        return try {
            val f = OfflineMaps.file(activity)
            if (raf == null || rafFile != f) {
                raf?.close()
                raf = RandomAccessFile(f, "r")
                rafFile = f
            }
            val r = raf!!
            val off = offset.toLong()
            val n = minOf(length.toLong(), (r.length() - off).coerceAtLeast(0)).toInt()
            val buf = ByteArray(n)
            r.seek(off)
            r.readFully(buf)
            Base64.encodeToString(buf, Base64.NO_WRAP)
        } catch (e: Exception) {
            Log.e("WebBridge", "readRange($offset, $length) failed", e)
            null
        }
    }

    @JavascriptInterface
    fun openSettings() {
        activity.runOnUiThread { activity.startActivity(Intent(activity, SettingsActivity::class.java)) }
    }

    @JavascriptInterface
    fun openOfflineManager() = openSettings()

    @JavascriptInterface
    fun onWebReady() {
        activity.runOnUiThread(onReady)
    }

    @JavascriptInterface
    fun log(msg: String) {
        Log.i("GpsMapsWeb", msg)
    }

    @Synchronized
    fun close() {
        try { raf?.close() } catch (_: Exception) {}
        raf = null
    }
}
