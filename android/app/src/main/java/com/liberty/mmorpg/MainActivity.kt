package com.liberty.mmorpg

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible

// The deployed game — same origin the TON Connect manifest and BotFather
// Mini App URL point at (see tonconnect-manifest.json).
const val GAME_URL = "https://libertymmo.duckdns.org/"
val GAME_HOST: String = Uri.parse(GAME_URL).host ?: "libertymmo.duckdns.org"

// js/network.js._initTelegramWidget() looks for this token in the WebView's
// user agent to decide the client has no Telegram Mini App context and
// should render the Telegram Login Widget instead of the "open in Telegram"
// splash. Keep the two in sync.
private const val UA_SUFFIX = " LibertyAndroidApp/1.0"

// Страница грузится дольше — показываем экран ошибки с диагностикой, а не
// вечную заставку.
private const val LOAD_TIMEOUT_MS = 30_000L

class MainActivity : AppCompatActivity() {

    private lateinit var webContainer: FrameLayout
    private var webView: WebView? = null
    private lateinit var splash: View
    private lateinit var offlineView: View
    private lateinit var offlineTitle: TextView
    private lateinit var offlineMessage: TextView

    private val ui = Handler(Looper.getMainLooper())
    private var pageLoaded = false
    private var lastBackAt = 0L
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    // Android 13+: уведомления — только с разрешения. Спрашиваем один раз,
    // после первой загрузки игры, а не на экране заставки.
    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private fun askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || !Push.configured) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        val prefs = getSharedPreferences("push", MODE_PRIVATE)
        if (prefs.getBoolean("asked", false)) return
        prefs.edit().putBoolean("asked", true).apply()
        ui.postDelayed({ if (!isFinishing) notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS) }, 4000)
    }

    private val loadTimeout = Runnable {
        if (!pageLoaded) showError(getString(R.string.err_timeout_title), getString(R.string.err_timeout_msg))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        // Игра — во весь экран и не гаснет, пока открыта.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersive()

        webContainer = findViewById(R.id.web_container)
        splash = findViewById(R.id.splash_overlay)
        offlineView = findViewById(R.id.offline_view)
        offlineTitle = findViewById(R.id.offline_title)
        offlineMessage = findViewById(R.id.offline_message)

        findViewById<Button>(R.id.retry_button).setOnClickListener { reload() }
        findViewById<Button>(R.id.diag_button).setOnClickListener { openDiagnostics() }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webView
                if (wv != null && wv.canGoBack() && !offlineView.isVisible) { wv.goBack(); return }
                // Случайное «назад» не должно выкидывать из боя.
                val now = System.currentTimeMillis()
                if (now - lastBackAt < 2000) { finish(); return }
                lastBackAt = now
                Toast.makeText(this@MainActivity, R.string.press_back_again, Toast.LENGTH_SHORT).show()
            }
        })

        createWebView()
        load()
        watchNetwork()
        // Новый токен FCM, пока игра открыта, — сразу в игру (js/network.js).
        Push.onToken = { tk -> ui.post { webView?.evaluateJavascript("window.__libertyPushToken&&window.__libertyPushToken(" + org.json.JSONObject.quote(tk) + ")", null) } }
    }

    private fun enterImmersive() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val c = WindowInsetsControllerCompat(window, window.decorView)
        c.hide(WindowInsetsCompat.Type.systemBars())
        c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) enterImmersive()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() {
        val wv = WebView(this)
        wv.setBackgroundColor(0xFF000000.toInt())
        webContainer.removeAllViews()
        webContainer.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        webView = wv

        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        @Suppress("DEPRECATION")
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.setSupportZoom(false)
        s.builtInZoomControls = false
        s.displayZoomControls = false
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.userAgentString = s.userAgentString + UA_SUFFIX
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.textZoom = 100 // крупный шрифт в системе не должен ломать интерфейс игры

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(wv, true)

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val scheme = uri.scheme
                // Keep the game and Telegram's own login-widget iframe (oauth.telegram.org)
                // inside the WebView; hand everything else (tg://, t.me deep links into
                // the Telegram app, mailto:, etc.) to the system so it opens for real.
                if (scheme == "http" || scheme == "https") {
                    val host = uri.host ?: ""
                    if (host == GAME_HOST || host == "telegram.org" || host.endsWith(".telegram.org")) return false
                }
                return openExternally(uri)
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (offlineView.isVisible) return
                pageLoaded = true
                ui.removeCallbacks(loadTimeout)
                splash.isVisible = false
                askNotificationsOnce()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                val online = isOnline()
                showError(
                    getString(if (online) R.string.err_server_title else R.string.err_offline_title),
                    getString(if (online) R.string.err_server_msg else R.string.err_offline_msg) +
                        "\n\n(" + error.description + ")"
                )
            }

            // Процесс отрисовки WebView упал (чаще всего — нехватка памяти).
            // Без этого обработчика падало бы всё приложение.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                webContainer.removeView(view)
                view.destroy()
                if (webView === view) webView = null
                createWebView()
                showError(getString(R.string.err_crash_title), getString(R.string.err_crash_msg))
                return true
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
            // Some Telegram flows call window.open: route them to the system
            // browser/Telegram app, since WebView has no second window.
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message): Boolean {
                val transport = resultMsg.obj as? WebView.WebViewTransport
                val popup = WebView(this@MainActivity)
                popup.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        openExternally(request.url)
                        return true
                    }
                }
                transport?.webView = popup
                resultMsg.sendToTarget()
                return true
            }
        }

        // AndroidLiberty.* — for js/network.js and js/ui.js.
        wv.addJavascriptInterface(JsBridge(), "AndroidLiberty")
    }

    private fun load() {
        pageLoaded = false
        ui.removeCallbacks(loadTimeout)
        ui.postDelayed(loadTimeout, LOAD_TIMEOUT_MS)
        webView?.loadUrl(GAME_URL)
    }

    private fun reload() {
        offlineView.isVisible = false
        splash.isVisible = true
        if (webView == null) createWebView()
        load()
    }

    private fun showError(title: String, message: String) {
        ui.removeCallbacks(loadTimeout)
        pageLoaded = false
        splash.isVisible = false
        offlineTitle.text = title
        offlineMessage.text = message
        offlineView.isVisible = true
    }

    private fun isOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    // Интернет вернулся, пока висит экран ошибки, — пробуем снова сами.
    private fun watchNetwork() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                ui.postDelayed({ if (offlineView.isVisible && !isFinishing) reload() }, 1500)
            }
        }
        try { cm.registerDefaultNetworkCallback(cb); networkCallback = cb } catch (_: Exception) { }
    }

    // ── диагностика ───────────────────────────────────────────────────────
    // Сначала спрашиваем у самой игры (соединение, пинг, FPS — две секунды
    // счёта кадров), потом открываем экран проверок с этими данными.
    private fun openDiagnostics() {
        val wv = webView
        if (wv == null || !pageLoaded) { startDiagnostics(null); return }
        Toast.makeText(this, R.string.diag_collecting, Toast.LENGTH_SHORT).show()
        wv.evaluateJavascript(JS_FPS_START, null)
        ui.postDelayed({
            val w = webView
            if (w == null) { startDiagnostics(null); return@postDelayed }
            w.evaluateJavascript(JS_GAME_STATE) { json -> startDiagnostics(json) }
        }, 2100)
    }

    private fun startDiagnostics(gameJson: String?) {
        val i = Intent(this, DiagnosticsActivity::class.java)
        if (gameJson != null && gameJson != "null") i.putExtra(DiagnosticsActivity.EXTRA_GAME, gameJson)
        startActivity(i)
    }

    private inner class JsBridge {
        // The Telegram Login Widget's session lives in a cookie on
        // oauth.telegram.org — cross-origin from the game, so page JS can't
        // clear it with document.cookie. This can, natively.
        @JavascriptInterface
        fun switchAccount() {
            runOnUiThread {
                val cm = CookieManager.getInstance()
                cm.removeAllCookies(null)
                cm.flush()
                reload()
            }
        }

        // Кнопка «Диагностика» в профиле игры (js/ui.js _renderAccountCard).
        @JavascriptInterface
        fun openDiagnostics() { runOnUiThread { this@MainActivity.openDiagnostics() } }

        @JavascriptInterface
        fun appVersion(): String = BuildConfig.VERSION_NAME

        // FCM-токен устройства для server/push.js; пусто — пуши не настроены
        // или токен ещё не выдан.
        @JavascriptInterface
        fun pushToken(): String = Push.token(applicationContext)
    }

    private fun openExternally(uri: Uri): Boolean {
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: ActivityNotFoundException) { }
        return true
    }

    override fun onResume() { super.onResume(); webView?.onResume() }
    override fun onPause() { webView?.onPause(); super.onPause() }

    override fun onDestroy() {
        Push.onToken = null
        ui.removeCallbacksAndMessages(null)
        networkCallback?.let {
            try { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) } catch (_: Exception) { }
        }
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    companion object {
        private const val JS_FPS_START = """(function(){
  window.__diagFps = null; var n = 0, t0 = performance.now();
  function f(t){ n++; if (t - t0 < 2000) requestAnimationFrame(f); else window.__diagFps = Math.round(n * 1000 / (t - t0)); }
  requestAnimationFrame(f);
})();"""

        // Top-level `let` of the game's scripts are reachable from an
        // evaluated script, so typeof-guard every one of them.
        private const val JS_GAME_STATE = """(function(){
  var s = (typeof socket !== 'undefined' && socket) ? socket : null, tr = null;
  try { tr = s && s.io && s.io.engine && s.io.engine.transport ? s.io.engine.transport.name : null; } catch (e) {}
  var mem = null;
  try { if (performance.memory) mem = Math.round(performance.memory.usedJSHeapSize / 1048576); } catch (e) {}
  return JSON.stringify({
    connected: !!(s && s.connected), transport: tr,
    ping: (typeof _pingMs !== 'undefined') ? _pingMs : null,
    fps: (typeof window.__diagFps === 'number') ? window.__diagFps : null,
    state: (typeof state !== 'undefined') ? String(state) : null,
    loggedIn: (typeof player !== 'undefined' && !!player),
    online: navigator.onLine, heapMb: mem,
    screen: window.innerWidth + 'x' + window.innerHeight + ' @' + (window.devicePixelRatio || 1)
  });
})();"""
    }
}
