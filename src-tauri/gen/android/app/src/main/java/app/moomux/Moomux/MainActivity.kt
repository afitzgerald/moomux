package app.moomux.Moomux

import android.content.ClipData
import android.content.ClipboardManager
import android.content.res.Configuration
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : TauriActivity() {
  private var appearanceReply: JavaScriptReplyProxy? = null
  // Settings → Appearance: "system", "light" or "dark". The bars follow it.
  private var appearanceSetting = "system"

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return

    val app = setOf("http://tauri.localhost", "https://tauri.localhost")
    // Only the bundled top-level app can subscribe. The reply is the system
    // appearance, and a fresh document subscribes again after host switches.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidAppearance", app) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame) return@addWebMessageListener
      when (val data = message.data) {
        "subscribe" -> {
          appearanceReply = reply
          reply.postMessage(appearance(resources.configuration))
        }
        "system", "light", "dark" -> {
          appearanceSetting = data
          paintSystemBars(resources.configuration)
        }
      }
    }
    // Terminal copies (OSC 52). WebView refuses navigator.clipboard without a user gesture.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidClipboard", app) { _, message, _, isMainFrame, _ ->
      val text = message.data
      if (isMainFrame && !text.isNullOrEmpty()) {
        getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Terminal", text))
      }
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    appearanceReply?.postMessage(appearance(newConfig))
    paintSystemBars(newConfig)
  }

  // Dark icons on a light app, light icons on a dark one, whatever the system says.
  private fun paintSystemBars(config: Configuration) {
    val light = (if (appearanceSetting == "system") appearance(config) else appearanceSetting) == "light"
    WindowCompat.getInsetsController(window, window.decorView).run {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
  }

  private fun appearance(config: Configuration): String =
    if ((config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES) "dark" else "light"
}
