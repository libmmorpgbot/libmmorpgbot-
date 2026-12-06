package com.liberty.mmorpg

import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

// ── Диагностика подключения и работы игры ──────────────────────────────────
// По шагам: устройство, WebView, сеть, DNS, сервер (/health), игровое
// соединение (WebSocket, как у клиента — сервер принимает только его),
// пинг, доступность Telegram (нужен для входа) и состояние самой игры,
// если она была открыта (данные приходят из MainActivity). Итог — сверху,
// отчёт можно скопировать или отправить в поддержку.
class DiagnosticsActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_GAME = "game_json"
        private const val TIMEOUT_MS = 8000
    }

    private enum class Level { OK, WARN, FAIL, INFO }
    private class Result(val title: String, val level: Level, val summary: String, val details: String = "", val hint: String = "")

    private val ui = Handler(Looper.getMainLooper())
    private val pool = Executors.newSingleThreadExecutor()
    private lateinit var list: LinearLayout
    private lateinit var verdict: TextView
    private lateinit var verdictBox: LinearLayout
    private val results = mutableListOf<Result>()
    private var running = false
    @Volatile private var alive = true

    private val gold = 0xFFEEC379.toInt()
    private val textColor = 0xFFF3DCAE.toInt()
    private val muted = 0xFFB7A683.toInt()
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF0C0A0D.toInt())
            setPadding(dp(14), dp(18), dp(14), dp(10))
        }
        root.addView(TextView(this).apply {
            setText(R.string.diag_title); setTextColor(gold); textSize = 22f
            typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD); gravity = Gravity.CENTER
        })
        root.addView(TextView(this).apply {
            text = "LIBERTY ${BuildConfig.VERSION_NAME} · $GAME_HOST"; setTextColor(muted); textSize = 12f
            gravity = Gravity.CENTER; setPadding(0, dp(2), 0, dp(10))
        })
        verdictBox = card(0xFF1E1A22.toInt(), 0x55EEC379)
        verdict = TextView(this).apply { setTextColor(textColor); textSize = 15f; typeface = Typeface.DEFAULT_BOLD }
        verdictBox.addView(verdict)
        root.addView(verdictBox)

        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list); isFillViewport = true }
        root.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        val row1 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(8), 0, 0) }
        row1.addView(button(getString(R.string.diag_retry), true) { runChecks() }, weight())
        row1.addView(button(getString(R.string.diag_copy), false) { copyReport() }, weight())
        row1.addView(button(getString(R.string.diag_share), false) { shareReport() }, weight())
        root.addView(row1)
        root.addView(button(getString(R.string.diag_back), false) { finish() },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })

        setContentView(root)
        runChecks()
    }

    override fun onDestroy() { alive = false; pool.shutdownNow(); super.onDestroy() }

    // ── UI helpers ──────────────────────────────────────────────────────────
    private fun weight() = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4); marginStart = dp(4) }

    private fun card(bg: Int, border: Int): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(12), dp(10), dp(12), dp(10))
        background = GradientDrawable().apply { setColor(bg); cornerRadius = dp(12).toFloat(); setStroke(dp(1), border) }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
    }

    private fun button(label: String, primary: Boolean, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 13f; typeface = Typeface.DEFAULT_BOLD
        setTextColor(if (primary) 0xFF1C130B.toInt() else gold)
        background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            if (primary) colors = intArrayOf(0xFFF6D48A.toInt(), 0xFFD39B43.toInt())
            else { setColor(0xFF221B25.toInt()); setStroke(dp(1), 0x77EEC379) }
        }
        setOnClickListener { onClick() }
    }

    private fun icon(l: Level) = when (l) { Level.OK -> "✅"; Level.WARN -> "⚠️"; Level.FAIL -> "❌"; Level.INFO -> "ℹ️" }
    private fun color(l: Level) = when (l) {
        Level.OK -> 0xFF7FE08A.toInt(); Level.WARN -> 0xFFFFC857.toInt(); Level.FAIL -> 0xFFFF6B6B.toInt(); Level.INFO -> 0xFF8FD8FF.toInt()
    }

    private fun addRow(r: Result) {
        val c = card(0xFF17131A.toInt(), (color(r.level) and 0x00FFFFFF) or 0x55000000)
        c.addView(TextView(this).apply {
            text = "${icon(r.level)}  ${r.title}"; setTextColor(textColor); textSize = 15f; typeface = Typeface.DEFAULT_BOLD
        })
        c.addView(TextView(this).apply { text = r.summary; setTextColor(color(r.level)); textSize = 13f; setPadding(0, dp(3), 0, 0) })
        if (r.details.isNotEmpty()) c.addView(TextView(this).apply {
            text = r.details; setTextColor(muted); textSize = 11.5f; setPadding(0, dp(4), 0, 0); typeface = Typeface.MONOSPACE
        })
        if (r.hint.isNotEmpty()) c.addView(TextView(this).apply {
            text = "💡 " + r.hint; setTextColor(textColor); textSize = 12.5f; setPadding(0, dp(6), 0, 0)
        })
        if (r.title == getString(R.string.diag_webview) && r.level != Level.OK) {
            c.addView(button(getString(R.string.diag_update_webview), false) {
                openUrl("market://details?id=com.google.android.webview", "https://play.google.com/store/apps/details?id=com.google.android.webview")
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })
        }
        list.addView(c)
    }

    private fun setVerdict(textValue: String, level: Level) {
        verdict.text = textValue
        verdict.setTextColor(color(level))
        (verdictBox.background as GradientDrawable).setStroke(dp(1), (color(level) and 0x00FFFFFF) or 0x99000000.toInt())
    }

    // ── run ─────────────────────────────────────────────────────────────────
    private fun runChecks() {
        if (running) return
        running = true
        results.clear(); list.removeAllViews()
        setVerdict(getString(R.string.diag_running), Level.INFO)
        val steps: List<() -> Result> = listOf(
            ::checkDevice, ::checkWebView, ::checkNetwork, ::checkDns, ::checkServer,
            ::checkWebSocket, ::checkPing, ::checkTelegram, ::checkPush, ::checkGame
        )
        pool.execute {
            for (step in steps) {
                if (!alive) return@execute
                val r = try { step() } catch (e: Exception) { Result("?", Level.FAIL, e.toString()) }
                ui.post { if (alive) { results.add(r); addRow(r) } }
            }
            ui.post { if (alive) { running = false; finishVerdict() } }
        }
    }

    private fun finishVerdict() {
        val fails = results.filter { it.level == Level.FAIL }
        val warns = results.filter { it.level == Level.WARN }
        when {
            fails.isNotEmpty() -> setVerdict(getString(R.string.diag_verdict_fail) + "\n• " + fails.joinToString("\n• ") { it.title }, Level.FAIL)
            warns.isNotEmpty() -> setVerdict(getString(R.string.diag_verdict_warn) + "\n• " + warns.joinToString("\n• ") { it.title }, Level.WARN)
            else -> setVerdict(getString(R.string.diag_verdict_ok), Level.OK)
        }
    }

    // ── checks ──────────────────────────────────────────────────────────────
    private fun checkDevice(): Result {
        val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val totalMb = mi.totalMem / 1048576; val availMb = mi.availMem / 1048576
        val d = "${Build.MANUFACTURER} ${Build.MODEL}\nAndroid ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})\n" +
            "ОЗУ: свободно $availMb из $totalMb МБ" + (if (mi.lowMemory) " — мало!" else "")
        return when {
            totalMb < 2000 -> Result(getString(R.string.diag_device), Level.WARN, "Мало оперативной памяти", d,
                "Закройте другие приложения и включите в игре режим энергосбережения 🌙.")
            mi.lowMemory -> Result(getString(R.string.diag_device), Level.WARN, "Память почти закончилась", d,
                "Закройте фоновые приложения — иначе Android может закрыть игру.")
            else -> Result(getString(R.string.diag_device), Level.OK, "В порядке", d)
        }
    }

    private fun checkWebView(): Result {
        val p = WebViewCompat.getCurrentWebViewPackage(this)
        val ver = p?.versionName ?: "неизвестно"
        val major = ver.substringBefore('.').toIntOrNull() ?: 0
        val d = "${p?.packageName ?: "?"} $ver"
        return when {
            p == null -> Result(getString(R.string.diag_webview), Level.FAIL, "WebView не найден", d,
                "Установите или включите «Android System WebView» в Google Play.")
            major in 1..99 -> Result(getString(R.string.diag_webview), Level.WARN, "Устаревшая версия ($major)", d,
                "Обновите «Android System WebView» — на старых версиях игра может тормозить или не загружаться.")
            else -> Result(getString(R.string.diag_webview), Level.OK, "Версия $major", d)
        }
    }

    private fun checkNetwork(): Result {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val n = cm.activeNetwork
        val caps = n?.let { cm.getNetworkCapabilities(it) }
            ?: return Result(getString(R.string.diag_network), Level.FAIL, "Нет подключения к интернету", "",
                "Включите Wi-Fi или мобильный интернет.")
        val type = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Мобильный интернет"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Другое"
        }
        val vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        val validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        val metered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        val d = "Тип: $type" + (if (vpn) " + VPN" else "") +
            "\nСкорость (оценка Android): ↓${caps.linkDownstreamBandwidthKbps / 1000} / ↑${caps.linkUpstreamBandwidthKbps / 1000} Мбит/с" +
            "\nПроверено системой: " + (if (validated) "да" else "нет") + (if (metered) "\nЛимитный трафик" else "")
        return if (!validated) Result(getString(R.string.diag_network), Level.WARN, "$type — интернет не подтверждён", d,
            "Сеть может требовать вход (Wi-Fi в кафе, гостинице) или работать с перебоями.")
        else Result(getString(R.string.diag_network), Level.OK, type + if (vpn) " (VPN)" else "", d)
    }

    private fun checkDns(): Result {
        val t0 = System.nanoTime()
        return try {
            val addrs = InetAddress.getAllByName(GAME_HOST)
            val ms = ms(t0)
            val d = addrs.joinToString(", ") { it.hostAddress ?: "?" } + "\nВремя: $ms мс"
            if (ms > 1500) Result(getString(R.string.diag_dns), Level.WARN, "Медленно: $ms мс", d, "Попробуйте другую сеть или DNS.")
            else Result(getString(R.string.diag_dns), Level.OK, "$ms мс", d)
        } catch (e: Exception) {
            Result(getString(R.string.diag_dns), Level.FAIL, "Адрес игры не найден", e.toString(),
                "Проверьте интернет. Если он работает — сеть или провайдер блокирует сайт: попробуйте другую сеть или VPN.")
        }
    }

    private fun checkServer(): Result {
        val t0 = System.nanoTime()
        return try {
            val (code, body) = httpGet("https://$GAME_HOST/health")
            val ms = ms(t0)
            val j = try { JSONObject(body) } catch (_: Exception) { null }
            val d = "HTTP $code · $ms мс" + (j?.let { "\nБаза: ${it.optString("db")} · сборка: ${it.optString("build").take(10)}" } ?: "")
            when {
                code != 200 -> Result(getString(R.string.diag_server), Level.FAIL, "Сервер ответил ошибкой $code", d,
                    "Похоже, на сервере неполадки или идут технические работы. Попробуйте позже.")
                j != null && !j.optBoolean("ok", true) -> Result(getString(R.string.diag_server), Level.FAIL, "Сервер работает, но база данных недоступна", d,
                    "Это проблема на стороне игры, не у вас. Попробуйте позже.")
                else -> Result(getString(R.string.diag_server), Level.OK, "Работает · $ms мс", d)
            }
        } catch (e: Exception) {
            Result(getString(R.string.diag_server), Level.FAIL, "Сервер недоступен", e.toString(),
                "Если интернет работает, а сервер нет — возможно, технические работы или блокировка провайдером.")
        }
    }

    // То же подключение, что у игры: socket.io поверх WebSocket. Сервер должен
    // ответить «101 Switching Protocols» и первым пакетом engine.io «0{…sid…}».
    private fun checkWebSocket(): Result {
        val t0 = System.nanoTime()
        var sock: SSLSocket? = null
        return try {
            val plain = Socket().apply { connect(InetSocketAddress(GAME_HOST, 443), TIMEOUT_MS); soTimeout = TIMEOUT_MS }
            val tcpMs = ms(t0)
            sock = (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(plain, GAME_HOST, 443, true) as SSLSocket
            sock.startHandshake()
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(GAME_HOST, sock.session)) throw Exception("сертификат не для $GAME_HOST")
            val tlsMs = ms(t0)
            val key = Base64.encodeToString(ByteArray(16).also { SecureRandom().nextBytes(it) }, Base64.NO_WRAP)
            val req = "GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: $GAME_HOST\r\nUpgrade: websocket\r\n" +
                "Connection: Upgrade\r\nSec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\nOrigin: https://$GAME_HOST\r\n" +
                "User-Agent: LibertyAndroidApp-diag/${BuildConfig.VERSION_NAME}\r\n\r\n"
            val out = sock.outputStream; val inp = sock.inputStream
            out.write(req.toByteArray()); out.flush()
            val status = readLine(inp)
            while (readLine(inp).isNotEmpty()) { /* headers */ }
            if (!status.contains(" 101")) throw Exception("ответ: $status")
            val payload = readFrame(inp)
            val okMs = ms(t0)
            // close frame, masked as a client must
            out.write(byteArrayOf(0x88.toByte(), 0x80.toByte(), 1, 2, 3, 4)); out.flush()
            val d = "TCP: $tcpMs мс · TLS: $tlsMs мс · готово: $okMs мс\nПервый пакет: ${payload.take(60)}"
            if (!payload.startsWith("0{")) Result(getString(R.string.diag_ws), Level.WARN, "Подключилось, но ответ необычный", d)
            else if (okMs > 3000) Result(getString(R.string.diag_ws), Level.WARN, "Работает, но медленно ($okMs мс)", d,
                "Вход и переходы между локациями будут долгими. Попробуйте другую сеть.")
            else Result(getString(R.string.diag_ws), Level.OK, "Работает · $okMs мс", d)
        } catch (e: Exception) {
            Result(getString(R.string.diag_ws), Level.FAIL, "Не удалось подключиться к игре", e.toString(),
                "Сайт открывается, а игровое соединение — нет: часто это блокировка WebSocket в сети (рабочий/школьный Wi-Fi, некоторые VPN). Попробуйте мобильный интернет.")
        } finally { try { sock?.close() } catch (_: Exception) { } }
    }

    private fun checkPing(): Result {
        val times = mutableListOf<Long>(); var lost = 0
        repeat(7) { i ->
            val t0 = System.nanoTime()
            try { httpGet("https://$GAME_HOST/health"); if (i > 0) times.add(ms(t0)) } catch (_: Exception) { if (i > 0) lost++ }
        }
        if (times.isEmpty()) return Result(getString(R.string.diag_ping), Level.FAIL, "Ответов нет", "Потеряно: $lost из 6")
        val avg = times.average().toLong(); val min = times.min(); val max = times.max()
        val jitter = max - min
        val d = "мин $min · сред $avg · макс $max мс · разброс $jitter мс · потери $lost/6"
        return when {
            lost > 1 || avg > 600 -> Result(getString(R.string.diag_ping), Level.FAIL, "Плохая связь: $avg мс", d,
                "Будут задержки и вылеты. Подойдите ближе к роутеру или переключитесь на другую сеть.")
            lost == 1 || avg > 250 || jitter > 400 -> Result(getString(R.string.diag_ping), Level.WARN, "Средняя связь: $avg мс", d,
                "Возможны рывки в бою. Wi-Fi обычно стабильнее мобильного интернета.")
            else -> Result(getString(R.string.diag_ping), Level.OK, "$avg мс", d)
        }
    }

    // Вход в приложении — через Telegram Login Widget: без telegram.org кнопка
    // входа не появится.
    private fun checkTelegram(): Result {
        val lines = mutableListOf<String>(); var bad = 0
        for (u in listOf("https://telegram.org/js/telegram-widget.js", "https://oauth.telegram.org/")) {
            val t0 = System.nanoTime()
            try { val (code, _) = httpGet(u); lines.add("${Uri.parse(u).host}: HTTP $code · ${ms(t0)} мс"); if (code >= 500) bad++ }
            catch (e: Exception) { bad++; lines.add("${Uri.parse(u).host}: ${e.javaClass.simpleName}") }
        }
        val d = lines.joinToString("\n")
        return if (bad > 0) Result(getString(R.string.diag_tg), Level.WARN, "Telegram недоступен из этой сети", d,
            "Кнопка «Войти через Telegram» может не появиться. Если вы уже вошли — играть можно. Иначе попробуйте другую сеть или VPN.")
        else Result(getString(R.string.diag_tg), Level.OK, "Доступен", d)
    }

    private fun checkPush(): Result {
        val t = getString(R.string.diag_push)
        if (!Push.configured) return Result(t, Level.INFO, "Не настроены в этой сборке", "Нет google-services.json при сборке приложения.")
        val nm = androidx.core.app.NotificationManagerCompat.from(this)
        val token = Push.token(this)
        val off = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 26) for ((id, name) in listOf(LibertyApp.CH_EVENTS to getString(R.string.ch_events), LibertyApp.CH_PERSONAL to getString(R.string.ch_personal))) {
            val ch = nm.getNotificationChannel(id)
            if (ch != null && ch.importance == android.app.NotificationManager.IMPORTANCE_NONE) off.add(name)
        }
        val d = "Разрешены: " + (if (nm.areNotificationsEnabled()) "да" else "нет") +
            "\nТокен устройства: " + (if (token.isNotEmpty()) token.take(12) + "…" else "нет") +
            (if (off.isNotEmpty()) "\nВыключены каналы: " + off.joinToString() else "")
        return when {
            !nm.areNotificationsEnabled() -> Result(t, Level.WARN, "Выключены", d,
                "Включите уведомления для LIBERTY в настройках Android, чтобы узнавать о боссах и событиях.")
            token.isEmpty() -> Result(t, Level.WARN, "Устройство ещё не зарегистрировано", d,
                "Нужны сервисы Google Play и интернет. Откройте игру ещё раз через минуту.")
            off.isNotEmpty() -> Result(t, Level.WARN, "Часть уведомлений выключена", d)
            else -> Result(t, Level.OK, "Включены", d)
        }
    }

    private fun checkGame(): Result {
        val raw = intent.getStringExtra(EXTRA_GAME)
            ?: return Result(getString(R.string.diag_game), Level.INFO, "Игра не была открыта",
                "Откройте диагностику из профиля в игре — тогда здесь будет её состояние.")
        return try {
            // evaluateJavascript отдаёт JSON-строку внутри JSON-строки.
            val j = JSONObject(org.json.JSONTokener(raw).nextValue() as String)
            val connected = j.optBoolean("connected"); val ping = j.optInt("ping", -1); val fps = j.optInt("fps", -1)
            val d = "Соединение: " + (if (connected) "есть (${j.optString("transport")})" else "нет") +
                "\nПинг в игре: " + (if (ping >= 0) "$ping мс" else "—") +
                "\nFPS: " + (if (fps >= 0) "$fps" else "—") +
                "\nСостояние: ${j.optString("state")} · вход: " + (if (j.optBoolean("loggedIn")) "да" else "нет") +
                (if (!j.isNull("heapMb")) "\nПамять игры: ${j.optInt("heapMb")} МБ" else "") +
                "\nЭкран: ${j.optString("screen")}"
            when {
                !connected && j.optBoolean("loggedIn") -> Result(getString(R.string.diag_game), Level.FAIL, "Игра потеряла соединение с сервером", d,
                    "Вернитесь в игру — она переподключится сама. Если нет, перезапустите приложение.")
                fps in 0..19 -> Result(getString(R.string.diag_game), Level.WARN, "Низкий FPS: $fps", d,
                    "Включите режим энергосбережения 🌙 или закройте другие приложения.")
                ping > 300 -> Result(getString(R.string.diag_game), Level.WARN, "Высокий пинг в игре: $ping мс", d, "Попробуйте другую сеть.")
                else -> Result(getString(R.string.diag_game), Level.OK, "Работает" + (if (fps > 0) " · $fps FPS" else ""), d)
            }
        } catch (e: Exception) {
            Result(getString(R.string.diag_game), Level.INFO, "Нет данных", raw.take(200))
        }
    }

    // ── net helpers ─────────────────────────────────────────────────────────
    private fun ms(t0: Long) = (System.nanoTime() - t0) / 1_000_000

    private fun httpGet(url: String): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = TIMEOUT_MS; c.readTimeout = TIMEOUT_MS; c.useCaches = false
        c.setRequestProperty("User-Agent", "LibertyAndroidApp-diag/${BuildConfig.VERSION_NAME}")
        return try {
            val code = c.responseCode
            val s = (if (code < 400) c.inputStream else c.errorStream)
            val body = s?.use { it.readBytes().take(4096).toByteArray().toString(Charsets.UTF_8) } ?: ""
            code to body
        } finally { c.disconnect() }
    }

    private fun readLine(inp: InputStream): String {
        val sb = StringBuilder()
        while (true) {
            val b = inp.read(); if (b < 0) break
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
            if (sb.length > 4096) break
        }
        return sb.toString()
    }

    private fun readFrame(inp: InputStream): String {
        fun rd(): Int { val b = inp.read(); if (b < 0) throw Exception("соединение закрыто"); return b }
        rd()
        var len = (rd() and 0x7F).toLong()
        if (len == 126L) len = ((rd() shl 8) or rd()).toLong()
        else if (len == 127L) { len = 0; repeat(8) { len = (len shl 8) or rd().toLong() } }
        val n = len.coerceAtMost(2048).toInt()
        val buf = ByteArray(n); var off = 0
        while (off < n) { val r = inp.read(buf, off, n - off); if (r < 0) break; off += r }
        return String(buf, 0, off, Charsets.UTF_8)
    }

    // ── report ──────────────────────────────────────────────────────────────
    private fun report(): String {
        val sb = StringBuilder()
        sb.append("LIBERTY — диагностика\n")
        sb.append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.US).format(Date())).append('\n')
        sb.append("Приложение ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) · $GAME_HOST\n\n")
        sb.append(verdict.text).append("\n\n")
        for (r in results) {
            sb.append(icon(r.level)).append(' ').append(r.title).append(": ").append(r.summary).append('\n')
            if (r.details.isNotEmpty()) sb.append(r.details.prependIndent("   ")).append('\n')
        }
        return sb.toString()
    }

    private fun copyReport() {
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("LIBERTY diag", report()))
        Toast.makeText(this, R.string.diag_copied, Toast.LENGTH_SHORT).show()
    }

    private fun shareReport() {
        val i = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, report()) }
        startActivity(Intent.createChooser(i, getString(R.string.diag_share)))
    }

    private fun openUrl(primary: String, fallback: String) {
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(primary))) }
        catch (_: Exception) { try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallback))) } catch (_: Exception) { } }
    }

}
