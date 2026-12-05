package app.moomux.Moomux

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import java.net.URI

// The in-app browser for dev-server links, as on the iPhone (phone_browser.m): every request goes
// through the computer's core proxy (port 45877), so localhost and *.test resolve on the computer.
// It runs in its own process (":browser" in the manifest): ProxyController applies to every
// WebView in a process, and the app's own WebView must never go through the proxy.
class BrowserActivity : Activity() {
  companion object {
    private const val EXTRA_HOST = "app.moomux.browser.host"
    private const val EXTRA_SESSION = "app.moomux.browser.session"
    private const val EXTRA_URL = "app.moomux.browser.url"
    // Core's ipc.TailnetProxyPort is fixed, independent of its IPC port.
    private const val PROXY_PORT = 45877

    fun open(context: Context, host: String, session: String, url: String?) {
      context.startActivity(Intent(context, BrowserActivity::class.java)
        .putExtra(EXTRA_HOST, host).putExtra(EXTRA_SESSION, session).putExtra(EXTRA_URL, url))
    }

    // A saved computer is "name", "name:port", "1.2.3.4:port" or "[v6]:port"; the proxy
    // listens on the same name.
    fun proxyHost(host: String): String? = runCatching { URI("moomux://$host").host }.getOrNull()
  }

  private lateinit var page: WebView
  private lateinit var address: EditText
  private lateinit var lastKey: String

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // A second WebView process needs its own data folder, set once before its first WebView.
    runCatching { WebView.setDataDirectorySuffix("browser") }
    val host = intent.getStringExtra(EXTRA_HOST) ?: return finish()
    val proxy = proxyHost(host) ?: return finish()
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
      Toast.makeText(this, "This Android WebView cannot route through the computer.", Toast.LENGTH_LONG).show()
      return finish()
    }
    // One last page per computer and session, like the iPhone's per-session store.
    lastKey = "last:$host|${intent.getStringExtra(EXTRA_SESSION) ?: ""}"
    val saved = getSharedPreferences("browser", MODE_PRIVATE)
    val start = intent.getStringExtra(EXTRA_URL) ?: saved.getString(lastKey, null) ?: "http://localhost/"

    address = EditText(this).apply {
      setSingleLine()
      inputType = EditorInfo.TYPE_TEXT_VARIATION_URI
      imeOptions = EditorInfo.IME_ACTION_GO
      setOnEditorActionListener { _, action, event ->
        if (action == EditorInfo.IME_ACTION_GO || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
          go(text.toString()); true
        } else false
      }
    }
    val reload = Button(this).apply { text = "Reload"; setOnClickListener { page.reload() } }
    val close = Button(this).apply { text = "Done"; setOnClickListener { finish() } }
    val bar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      addView(address, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      addView(reload)
      addView(close)
    }
    page = WebView(this).apply {
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      // Remote content gets no app bridges: this WebView has none, and it stays in this activity.
      webViewClient = object : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
          if (!address.hasFocus()) address.setText(url)
          saved.edit().putString(lastKey, url).apply()
        }
      }
    }
    setContentView(LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      fitsSystemWindows = true
      addView(bar)
      addView(page, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    })
    // No direct fallback: a page that cannot go through the computer must not load from the phone.
    // Chromium sends localhost and loopback straight out unless its implicit bypass is removed,
    // and localhost is exactly what a dev server is.
    val rules = ProxyConfig.Builder().addProxyRule("$proxy:$PROXY_PORT").removeImplicitRules().build()
    ProxyController.getInstance().setProxyOverride(rules, mainExecutor) { go(start) }
  }

  private fun go(text: String) {
    val url = text.trim().let { if ("://" in it) it else "http://$it" }
    val scheme = runCatching { URI(url).scheme }.getOrNull()
    if (scheme != "http" && scheme != "https") return
    address.clearFocus()
    page.loadUrl(url)
  }

  override fun onBackPressed() {
    if (::page.isInitialized && page.canGoBack()) page.goBack() else super.onBackPressed()
  }

  override fun onDestroy() {
    if (::page.isInitialized) page.destroy()
    super.onDestroy()
  }
}
