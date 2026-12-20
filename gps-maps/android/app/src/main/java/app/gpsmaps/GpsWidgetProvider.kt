package app.gpsmaps

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/**
 * Home-screen widget: latitude/longitude, accuracy, satellites used in fix, age.
 * Tap opens the app; the refresh button starts a one-shot GPS fix (foreground service).
 */
class GpsWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context, manager, ids)
    }

    companion object {
        @Volatile private var lastUpdate = 0L

        /** Throttled update, called for every GPS fix. */
        fun maybeUpdate(ctx: Context, fix: GpsTracker.Fix) {
            val now = System.currentTimeMillis()
            if (now - lastUpdate < 3000) return
            lastUpdate = now
            updateAll(ctx)
        }

        fun updateAll(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx) ?: return
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, GpsWidgetProvider::class.java))
            if (ids.isNotEmpty()) render(ctx, mgr, ids)
        }

        private fun render(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
            val fix = GpsTracker.lastFix ?: Prefs(ctx).lastFix()
            val views = RemoteViews(ctx.packageName, R.layout.widget_gps)
            if (fix != null) {
                views.setTextViewText(R.id.wLatLon, Format.latLon(fix))
                views.setTextViewText(R.id.wDetails, "${Format.details(fix)} · ${Format.age(GpsTracker.ageSeconds(fix))}")
            } else {
                views.setTextViewText(R.id.wLatLon, "--.-----, --.-----")
                views.setTextViewText(R.id.wDetails, ctx.getString(R.string.waiting_fix))
            }
            val open = PendingIntent.getActivity(
                ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            views.setOnClickPendingIntent(R.id.widgetRoot, open)
            val refresh = PendingIntent.getForegroundService(
                ctx, 2, Intent(ctx, LocationService::class.java).setAction(LocationService.ACTION_ONESHOT),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            views.setOnClickPendingIntent(R.id.wRefresh, refresh)
            mgr.updateAppWidget(ids, views)
        }
    }
}
