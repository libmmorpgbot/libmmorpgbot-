package com.liberty.mmorpg

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging

// Приложение целиком: каналы уведомлений и Firebase (пуши, server/push.js).
class LibertyApp : Application() {

    override fun onCreate() {
        super.onCreate()
        createChannels(this)
        Push.init(this)
    }

    companion object {
        const val CH_EVENTS = "events"     // анонсы событий: босс, турнир, башня…
        const val CH_PERSONAL = "personal" // лично игроку: лот продан, пополнение

        fun createChannels(ctx: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
            nm.createNotificationChannel(NotificationChannel(CH_EVENTS, ctx.getString(R.string.ch_events), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = ctx.getString(R.string.ch_events_desc) })
            nm.createNotificationChannel(NotificationChannel(CH_PERSONAL, ctx.getString(R.string.ch_personal), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = ctx.getString(R.string.ch_personal_desc) })
        }
    }
}

// Firebase поднимается вручную из BuildConfig (см. app/build.gradle): без
// google-services.json всё это просто выключено.
object Push {
    private const val PREFS = "push"
    private const val KEY_TOKEN = "token"
    @Volatile var onToken: ((String) -> Unit)? = null

    val configured: Boolean get() = BuildConfig.FCM_APP_ID.isNotEmpty() && BuildConfig.FCM_API_KEY.isNotEmpty()

    fun init(ctx: Context) {
        if (!configured) return
        try {
            if (FirebaseApp.getApps(ctx).isEmpty()) {
                FirebaseApp.initializeApp(ctx, FirebaseOptions.Builder()
                    .setApplicationId(BuildConfig.FCM_APP_ID)
                    .setApiKey(BuildConfig.FCM_API_KEY)
                    .setProjectId(BuildConfig.FCM_PROJECT_ID)
                    .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
                    .build())
            }
            FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
                if (t.isSuccessful && !t.result.isNullOrEmpty()) save(ctx, t.result)
            }
        } catch (_: Exception) { }
    }

    fun token(ctx: Context): String = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_TOKEN, "") ?: ""

    fun save(ctx: Context, token: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_TOKEN, token).apply()
        onToken?.invoke(token)
    }
}
