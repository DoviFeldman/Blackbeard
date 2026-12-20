package app.gpsmaps

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import java.io.File

/**
 * Offline map = one PMTiles file (built on the server by router/setup.sh) downloaded with
 * the system DownloadManager into app-specific storage. The web app reads it through
 * WebBridge.readRange(), so it works with no network at all.
 */
object OfflineMaps {
    private const val TAG = "OfflineMaps"
    private const val DIR = "maps"
    private const val NAME = "region.pmtiles"
    private const val PART = "region.pmtiles.part"

    private fun dir(ctx: Context): File = (ctx.getExternalFilesDir(DIR) ?: File(ctx.filesDir, DIR)).apply { mkdirs() }

    fun file(ctx: Context): File = File(dir(ctx), NAME)

    data class Progress(val status: Int, val done: Long, val total: Long, val reason: Int)

    fun start(ctx: Context, url: String): Long {
        val dm = ctx.getSystemService(DownloadManager::class.java)
        val prefs = Prefs(ctx)
        if (prefs.downloadId >= 0) dm.remove(prefs.downloadId)
        File(dir(ctx), PART).delete()
        val req = DownloadManager.Request(Uri.parse(url))
            .setTitle("GPS Maps offline map")
            .setDescription(url)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(ctx, DIR, PART)
        val id = dm.enqueue(req)
        prefs.downloadId = id
        return id
    }

    fun progress(ctx: Context): Progress? {
        val id = Prefs(ctx).downloadId
        if (id < 0) return null
        val dm = ctx.getSystemService(DownloadManager::class.java)
        dm.query(DownloadManager.Query().setFilterById(id))?.use { c ->
            if (!c.moveToFirst()) return null
            return Progress(
                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
                reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
            )
        }
        return null
    }

    /** Move a finished download into place. Safe to call repeatedly. Returns true if a new map was installed. */
    @Synchronized
    fun checkPending(ctx: Context): Boolean {
        val prefs = Prefs(ctx)
        val p = progress(ctx) ?: return false
        when (p.status) {
            DownloadManager.STATUS_SUCCESSFUL -> {
                val part = File(dir(ctx), PART)
                prefs.downloadId = -1
                if (part.isFile && part.length() > 0) {
                    val target = file(ctx)
                    target.delete()
                    if (part.renameTo(target)) {
                        prefs.configVersion = prefs.configVersion + 1 // reload web app with offline map
                        Log.i(TAG, "offline map installed: ${target.length()} bytes")
                        return true
                    }
                }
            }
            DownloadManager.STATUS_FAILED -> {
                Log.w(TAG, "download failed, reason ${p.reason}")
            }
        }
        return false
    }

    fun delete(ctx: Context) {
        val prefs = Prefs(ctx)
        if (prefs.downloadId >= 0) {
            ctx.getSystemService(DownloadManager::class.java).remove(prefs.downloadId)
            prefs.downloadId = -1
        }
        file(ctx).delete()
        File(dir(ctx), PART).delete()
        prefs.configVersion = prefs.configVersion + 1
    }
}

class OfflineMapReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == DownloadManager.ACTION_DOWNLOAD_COMPLETE) OfflineMaps.checkPending(context)
    }
}
