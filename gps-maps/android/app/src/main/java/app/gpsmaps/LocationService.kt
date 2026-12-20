package app.gpsmaps

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log

/**
 * Foreground service that keeps GPS_PROVIDER running while the app is in the background,
 * so the home-screen widget stays current.
 *  - continuous: runs until disabled in Settings
 *  - one-shot (widget refresh button): stops after a good fix or after 3 minutes
 */
class LocationService : Service(), GpsTracker.Listener {

    companion object {
        private const val CHANNEL = "gps"
        private const val NOTIF_ID = 42
        private const val CLIENT = "service"
        const val ACTION_ONESHOT = "app.gpsmaps.ONESHOT"
        const val ACTION_CONTINUOUS = "app.gpsmaps.CONTINUOUS"
        const val ACTION_STOP = "app.gpsmaps.STOP"
        private const val ONESHOT_TIMEOUT_MS = 3 * 60 * 1000L

        fun start(ctx: Context, continuous: Boolean) {
            val i = Intent(ctx, LocationService::class.java)
                .setAction(if (continuous) ACTION_CONTINUOUS else ACTION_ONESHOT)
            try { ctx.startForegroundService(i) } catch (e: Exception) { Log.w("LocationService", "start failed", e) }
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, LocationService::class.java))
        }
    }

    private var continuous = false
    private val handler = Handler(Looper.getMainLooper())
    private val timeout = Runnable { if (!continuous) stopSelf() }
    private var lastNotif = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stopSelf(); return START_NOT_STICKY }
        continuous = intent?.action == ACTION_CONTINUOUS || (intent == null && Prefs(this).backgroundGps)
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, buildNotification("Starting GPS…"), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(NOTIF_ID, buildNotification("Starting GPS…"))
            }
        } catch (e: Exception) {
            // e.g. missing permission or background-start restrictions on newer Android
            Log.w("LocationService", "cannot start foreground", e)
            stopSelf()
            return START_NOT_STICKY
        }
        GpsTracker.addListener(this)
        if (!GpsTracker.start(this, CLIENT)) { stopSelf(); return START_NOT_STICKY }
        handler.removeCallbacks(timeout)
        if (!continuous) handler.postDelayed(timeout, ONESHOT_TIMEOUT_MS)
        return if (continuous) START_STICKY else START_NOT_STICKY
    }

    override fun onFix(fix: GpsTracker.Fix) {
        val now = System.currentTimeMillis()
        if (now - lastNotif > 5000) {
            lastNotif = now
            getSystemService(NotificationManager::class.java)
                .notify(NOTIF_ID, buildNotification("${Format.latLon(fix)} · ${Format.details(fix)}"))
        }
        if (!continuous && fix.accuracy in 0.1f..30f && GpsTracker.ageSeconds(fix) < 10) {
            GpsWidgetProvider.updateAll(this)
            stopSelf()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(timeout)
        GpsTracker.removeListener(this)
        GpsTracker.stop(CLIENT)
        GpsWidgetProvider.updateAll(this)
        super.onDestroy()
    }

    private fun buildNotification(text: String): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, LocationService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(if (continuous) "GPS running" else "Getting GPS fix")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }
}
