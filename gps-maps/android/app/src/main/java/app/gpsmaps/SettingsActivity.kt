package app.gpsmaps

import android.app.Activity
import android.app.DownloadManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ProgressBar
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** Plain framework Settings screen (no AndroidX): server URL, search, map source, GPS, offline map. */
class SettingsActivity : Activity() {

    private lateinit var prefs: Prefs
    private val handler = Handler(Looper.getMainLooper())

    private val searchTypes = arrayOf("photon", "nominatim")
    private val mapSources = arrayOf("auto", "pmtiles", "online")
    private val mapSourceLabels = arrayOf("Auto (offline file > server > OpenFreeMap)", "Self-hosted PMTiles only", "OpenFreeMap (online)")
    private val unitValues = arrayOf("auto", "metric", "imperial")

    private lateinit var serverUrl: EditText
    private lateinit var searchUrl: EditText
    private lateinit var searchType: Spinner
    private lateinit var mapSource: Spinner
    private lateinit var units: Spinner
    private lateinit var bgGps: CheckBox
    private lateinit var offlineUrl: EditText
    private lateinit var offlineStatus: TextView
    private lateinit var offlineProgress: ProgressBar

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        actionBar?.setDisplayHomeAsUpEnabled(true)
        prefs = Prefs(this)

        serverUrl = findViewById(R.id.serverUrl)
        searchUrl = findViewById(R.id.searchUrl)
        searchType = findViewById(R.id.searchType)
        mapSource = findViewById(R.id.mapSource)
        units = findViewById(R.id.units)
        bgGps = findViewById(R.id.bgGps)
        offlineUrl = findViewById(R.id.offlineUrl)
        offlineStatus = findViewById(R.id.offlineStatus)
        offlineProgress = findViewById(R.id.offlineProgress)

        searchType.adapter = adapter(arrayOf("Photon", "Nominatim"))
        mapSource.adapter = adapter(mapSourceLabels)
        units.adapter = adapter(arrayOf("Auto", "Kilometres", "Miles"))

        serverUrl.setText(prefs.serverUrl)
        searchUrl.setText(prefs.searchUrl)
        searchType.setSelection(searchTypes.indexOf(prefs.searchType).coerceAtLeast(0))
        mapSource.setSelection(mapSources.indexOf(prefs.mapSource).coerceAtLeast(0))
        units.setSelection(unitValues.indexOf(prefs.units).coerceAtLeast(0))
        bgGps.isChecked = prefs.backgroundGps
        offlineUrl.setText(prefs.offlineUrl)
        offlineUrl.hint = prefs.effectiveOfflineUrl().ifBlank { "https://your-server/tiles/region.pmtiles" }

        findViewById<Button>(R.id.save).setOnClickListener { save(); finish() }
        findViewById<Button>(R.id.testServer).setOnClickListener { testServer() }
        findViewById<Button>(R.id.injectXtra).setOnClickListener {
            toast(if (GpsTracker.injectAssistData(this)) "Requested XTRA + time injection" else "GPS driver did not accept the request")
        }
        findViewById<Button>(R.id.downloadOffline).setOnClickListener {
            save()
            val url = prefs.effectiveOfflineUrl()
            if (url.isBlank()) toast("Set the server URL or a PMTiles URL first")
            else { OfflineMaps.start(this, url); toast("Download started"); pollProgress() }
        }
        findViewById<Button>(R.id.deleteOffline).setOnClickListener {
            OfflineMaps.delete(this); toast("Offline map deleted"); refreshOffline()
        }
    }

    override fun onResume() {
        super.onResume()
        OfflineMaps.checkPending(this)
        refreshOffline()
        pollProgress()
    }

    override fun onPause() {
        handler.removeCallbacksAndMessages(null)
        super.onPause()
    }

    override fun onNavigateUp(): Boolean { finish(); return true }

    private fun adapter(items: Array<String>) =
        ArrayAdapter(this, android.R.layout.simple_spinner_item, items).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }

    private fun save() {
        prefs.serverUrl = serverUrl.text.toString()
        prefs.searchUrl = searchUrl.text.toString()
        prefs.searchType = searchTypes[searchType.selectedItemPosition.coerceAtLeast(0)]
        prefs.mapSource = mapSources[mapSource.selectedItemPosition.coerceAtLeast(0)]
        prefs.units = unitValues[units.selectedItemPosition.coerceAtLeast(0)]
        prefs.offlineUrl = offlineUrl.text.toString()
        val bgChanged = prefs.backgroundGps != bgGps.isChecked
        prefs.backgroundGps = bgGps.isChecked
        if (bgChanged) {
            if (bgGps.isChecked) LocationService.start(this, continuous = true) else LocationService.stop(this)
        }
        prefs.configVersion = prefs.configVersion + 1
    }

    private fun testServer() {
        val base = Prefs.normalizeUrl(serverUrl.text.toString())
        val status = findViewById<TextView>(R.id.serverStatus)
        if (base.isBlank()) { status.text = "Enter a server URL"; return }
        status.text = "Testing $base …"
        thread {
            val api = probe("$base/api/health")
            val tiles = probe("$base/tiles/region.pmtiles", head = true)
            runOnUiThread { status.text = "Router: $api\nMap file: $tiles" }
        }
    }

    private fun probe(url: String, head: Boolean = false): String = try {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 8000; c.readTimeout = 8000
        if (head) c.requestMethod = "HEAD"
        val code = c.responseCode
        val len = c.contentLengthLong
        c.disconnect()
        when {
            code == 200 && head && len > 0 -> "OK (${Format.bytes(len)})"
            code == 200 -> "OK"
            code == 502 || code == 504 -> "HTTP $code (still importing? check docker compose logs)"
            else -> "HTTP $code"
        }
    } catch (e: Exception) {
        "failed: ${e.javaClass.simpleName} ${e.message ?: ""}"
    }

    private fun refreshOffline() {
        val f = OfflineMaps.file(this)
        offlineStatus.text = if (f.isFile && f.length() > 0) "Installed: ${Format.bytes(f.length())}" else "No offline map downloaded"
    }

    private fun pollProgress() {
        handler.removeCallbacksAndMessages(null)
        val p = OfflineMaps.progress(this)
        if (p == null) { offlineProgress.visibility = View.GONE; return }
        when (p.status) {
            DownloadManager.STATUS_RUNNING, DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED -> {
                offlineProgress.visibility = View.VISIBLE
                offlineProgress.isIndeterminate = p.total <= 0
                if (p.total > 0) offlineProgress.progress = (p.done * 1000 / p.total).toInt()
                offlineStatus.text = "Downloading… ${Format.bytes(p.done)}" + if (p.total > 0) " / ${Format.bytes(p.total)}" else ""
                handler.postDelayed({ pollProgress() }, 1000)
            }
            DownloadManager.STATUS_SUCCESSFUL -> {
                offlineProgress.visibility = View.GONE
                OfflineMaps.checkPending(this)
                refreshOffline()
            }
            DownloadManager.STATUS_FAILED -> {
                offlineProgress.visibility = View.GONE
                offlineStatus.text = "Download failed (reason ${p.reason}). Check the URL / server."
                prefs.downloadId = -1
            }
        }
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
