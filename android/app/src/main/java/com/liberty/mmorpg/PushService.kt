package com.liberty.mmorpg

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

// Приём пушей. Когда приложение свёрнуто, уведомление показывает сама
// система (в сообщении есть notification + канал). Сюда попадают сообщения,
// пришедшие, пока игра открыта: тогда игрок и так видит событие в игре, и
// дублировать его шторкой не нужно; исключение — data-only сообщения.
class PushService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        Push.save(applicationContext, token)
    }

    override fun onMessageReceived(msg: RemoteMessage) {
        val inForeground = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        if (inForeground) return
        val title = msg.notification?.title ?: msg.data["title"] ?: return
        val body = msg.notification?.body ?: msg.data["body"] ?: ""
        val channel = msg.data["channel"]?.takeIf { it == LibertyApp.CH_PERSONAL } ?: LibertyApp.CH_EVENTS
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = PendingIntent.getActivity(this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_stat_liberty)
            .setColor(0xFFEEC379.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open)
            .build()
        NotificationManagerCompat.from(this).notify((msg.data["tag"] ?: title).hashCode(), n)
    }
}
