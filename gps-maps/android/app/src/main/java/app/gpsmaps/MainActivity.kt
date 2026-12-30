package app.gpsmaps

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * Hosts the bundled web app (APK assets, copied from /web) in a WebView and feeds it
 * native GPS fixes from [GpsTracker]. WebView geolocation is disabled on purpose:
 * on most phones it is backed by Google Play Services.
 */
class MainActivity : Activity(), GpsTracker.Listener {

    companion object {
        const val TAG = "GpsMaps"
        const val ORIGIN_HOST = "appassets.androidplatform.net"
        const val SITE = "https://dovifeldman.github.io/Blackbeard/"
        const val START_URL = "https://$ORIGIN_HOST/index.html"
        private const val REQ_PERMS = 1
        private const val CLIENT = "activity"
    }

    private lateinit var web: WebView
    private lateinit var chip: TextView
    private lateinit var bridge: WebBridge
    private lateinit var prefs: Prefs
    private var pageReady = false
    private var loadedConfigVersion = -1

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)
        web = findViewById(R.id.webview)
        chip = findViewById(R.id.gpsChip)
        chip.setOnClickListener {
            if (!GpsTracker.isGpsEnabled(this)) startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        }

        if (0 != (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE)) WebView.setWebContentsDebuggingEnabled(true)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(false)          // never use WebView (Google) geolocation
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW // allow http:// self-hosted server
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
        }
        bridge = WebBridge(this) { pageReady = true; GpsTracker.lastFix?.let { pushToWeb(it) } }
        web.addJavascriptInterface(bridge, "AndroidBridge")
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d("GpsMapsWeb", "${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
        }
        web.webViewClient = AssetWebViewClient()

        loadedConfigVersion = prefs.configVersion
        web.loadUrl(startUrl(intent))
        OfflineMaps.checkPending(this)
        requestPermissionsIfNeeded()
    }

    /**
     * Optional intent extra "route" = "lat,lon;lat,lon[;mode]" opens directions between two
     * points (handled by the web app's #route= link; used by the CI smoke test).
     */
    private fun startUrl(i: Intent?): String {
        val route = i?.getStringExtra("route")?.takeIf { it.isNotBlank() } ?: return START_URL
        return "$START_URL#route=" + Uri.encode(route, ",;.-")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // Same document, new #route= fragment: the page handles it on "hashchange".
        if (intent.hasExtra("route")) web.loadUrl(startUrl(intent))
    }

    override fun onStart() {
        super.onStart()
        GpsTracker.addListener(this)
        startGps()
        GpsTracker.lastFix?.let { onFix(it) }
    }

    override fun onResume() {
        super.onResume()
        if (prefs.configVersion != loadedConfigVersion) {
            loadedConfigVersion = prefs.configVersion
            pageReady = false
            bridge.close()
            web.loadUrl(startUrl(intent))
        }
        if (!GpsTracker.isGpsEnabled(this)) chip.text = "GPS is off – tap to turn on location"
    }

    override fun onStop() {
        GpsTracker.removeListener(this)
        GpsTracker.stop(CLIENT)
        super.onStop()
    }

    override fun onDestroy() {
        bridge.close()
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    private fun startGps() {
        if (!GpsTracker.hasPermission(this)) {
            chip.text = "Location permission needed"
            return
        }
        if (!GpsTracker.start(this, CLIENT)) chip.text = "No GPS available"
        else if (GpsTracker.lastFix == null) chip.text = getString(R.string.waiting_fix)
        if (prefs.backgroundGps) LocationService.start(this, continuous = true)
    }

    private fun requestPermissionsIfNeeded() {
        val wanted = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        val missing = wanted.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), REQ_PERMS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_PERMS) startGps()
    }

    // ---- GpsTracker.Listener ----
    override fun onFix(fix: GpsTracker.Fix) {
        val text = "${Format.latLon(fix)} · ${Format.details(fix)}"
        chip.text = text
        Log.i(TAG, "chip: $text")
        pushToWeb(fix)
    }

    override fun onSatellites(used: Int, visible: Int) {
        if (GpsTracker.lastFix == null) chip.text = "${getString(R.string.waiting_fix)} ($used/$visible sats)"
    }

    override fun onProviderState(enabled: Boolean) {
        if (!enabled) chip.text = "GPS is off – tap to turn on location"
        else if (GpsTracker.lastFix == null) chip.text = getString(R.string.waiting_fix)
    }

    private fun pushToWeb(f: GpsTracker.Fix) {
        if (!pageReady) return
        val js = String.format(
            Locale.US,
            "window.gpsMaps&&window.gpsMaps.setLocation(%.7f,%.7f,%.1f,%.1f,%.2f,%d)",
            f.lat, f.lon, f.accuracy, f.bearing, f.speed, f.satsUsed
        )
        web.evaluateJavascript(js, null)
    }

    /** Serves the bundled web app from APK assets at https://appassets.androidplatform.net/ */
    private inner class AssetWebViewClient : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.host != ORIGIN_HOST) return null // network (server API, tiles, search)
            var path = (url.path ?: "/").trimStart('/')
            if (path.isEmpty()) path = "index.html"
            return try {
                val stream = assets.open(path)
                WebResourceResponse(mimeType(path), if (isText(path)) "utf-8" else null, stream).apply {
                    responseHeaders = mapOf("Cache-Control" to "no-cache", "Access-Control-Allow-Origin" to "*")
                }
            } catch (e: IOException) {
                areaFile(path)?.let { return it }
                WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
            }
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.host == ORIGIN_HOST) return false
            // External links (attribution etc.) open in the browser.
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url.toString()))) } catch (_: Exception) {}
            return true
        }
    }

    /**
     * An area whose files are not bundled (regions.json "apk": false): downloaded from the website
     * the first time it is used, kept in the app's own storage for offline use and renewed after
     * two weeks when there is a connection. Runs on a WebView background thread.
     */
    private val areaLock = Any()
    private fun areaFile(path: String): WebResourceResponse? {
        if (!Regex("data/[a-z0-9-]+\\.gm[gs]").matches(path)) return null
        val dir = File(filesDir, "areas").apply { mkdirs() }
        val f = File(dir, path.substringAfterLast('/'))
        synchronized(areaLock) {
            if (!f.exists() || System.currentTimeMillis() - f.lastModified() > 14L * 86400000L) {
                val tmp = File(dir, f.name + ".part")
                try {
                    val c = URL(SITE + path).openConnection() as HttpURLConnection
                    c.connectTimeout = 15000
                    c.readTimeout = 30000
                    try {
                        if (c.responseCode == 200) {
                            c.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
                            if (c.contentLengthLong < 0 || c.contentLengthLong == tmp.length()) tmp.renameTo(f)
                        }
                    } finally { c.disconnect() }
                } catch (_: IOException) {
                } finally { tmp.delete() }
            }
        }
        if (!f.exists()) return null
        return WebResourceResponse("application/octet-stream", null, f.inputStream()).apply {
            responseHeaders = mapOf("Cache-Control" to "no-cache", "Access-Control-Allow-Origin" to "*")
        }
    }

    private fun isText(p: String) = p.endsWith(".html") || p.endsWith(".js") || p.endsWith(".css") ||
        p.endsWith(".json") || p.endsWith(".svg") || p.endsWith(".webmanifest")

    private fun mimeType(p: String): String = when (p.substringAfterLast('.', "").lowercase(Locale.US)) {
        "html" -> "text/html"
        "js" -> "application/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "webmanifest" -> "application/manifest+json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "pbf" -> "application/x-protobuf"
        else -> "application/octet-stream"
    }
}
