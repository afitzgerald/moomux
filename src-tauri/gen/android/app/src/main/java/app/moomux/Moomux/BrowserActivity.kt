package app.moomux.Moomux

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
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
import androidx.webkit.ProfileStore
import androidx.webkit.ProxyController
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.util.UUID

// The in-app browser for dev-server links, as on the iPhone (phone_browser.m): every request goes
// through the computer's core proxy (port 45877), so localhost and *.test resolve on the computer.
// It runs in its own process (":browser" in the manifest): ProxyController applies to every
// WebView in a process, and the app's own WebView must never go through the proxy.
// Each computer and session gets its own WebView profile (cookies, storage), like the iPhone's
// per-session data store, and loses it once the session ends or the computer is removed.
class BrowserActivity : Activity() {
  companion object {
    private const val EXTRA_HOST = "app.moomux.browser.host"
    private const val EXTRA_SESSION = "app.moomux.browser.session"
    private const val EXTRA_URL = "app.moomux.browser.url"
    // Core's ipc.TailnetProxyPort is fixed, independent of its IPC port.
    private const val PROXY_PORT = 45877
    // Live sessions per computer, written by the app's process and read here.
    private const val LIVE = "browser-sessions.json"
    // Profiles already unlinked from their session, still to be deleted.
    private const val PENDING = "pending"

    fun open(context: Context, host: String, session: String, url: String?) {
      context.startActivity(Intent(context, BrowserActivity::class.java)
        .putExtra(EXTRA_HOST, host).putExtra(EXTRA_SESSION, session).putExtra(EXTRA_URL, url))
    }

    // A saved computer is "name", "name:port", "1.2.3.4:port" or "[v6]:port"; the proxy
    // listens on the same name.
    fun proxyHost(host: String): String? = runCatching { URI("moomux://$host").host }.getOrNull()

    // Runs in the app's process, like the iPhone's sweep_phone_browsers. Profiles live in the
    // browser process, so it deletes the stale ones the next time it opens.
    fun recordLive(context: Context, host: String, sessions: JSONArray) {
      val file = File(context.filesDir, LIVE)
      val live = runCatching { JSONObject(file.readText()) }.getOrElse { JSONObject() }
      live.put(host.lowercase(), sessions)
      val temp = File(context.filesDir, "$LIVE.tmp")
      temp.writeText(live.toString())
      check(temp.renameTo(file))
    }
  }

  private lateinit var page: WebView
  private lateinit var address: EditText
  private lateinit var external: Button
  private var externalUrl: String? = null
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
    val saved = getSharedPreferences("browser", MODE_PRIVATE)
    // Without MULTI_PROFILE (an older WebView) every session shares the default profile.
    val profiles = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    val key = "profile:${host.lowercase()}|${intent.getStringExtra(EXTRA_SESSION) ?: ""}"
    sweep(saved, key, profiles)
    val id = saved.getString(key, null)
      ?: UUID.randomUUID().toString().also { saved.edit().putString(key, it).apply() }
    // One last page per computer and session.
    lastKey = "last:$id"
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
    val reload = Button(this).apply {
      text = "↻"
      textSize = 22f
      contentDescription = "Reload"
      setOnClickListener { page.reload() }
    }
    external = Button(this).apply {
      text = "↗"
      textSize = 22f
      contentDescription = "Open in Default Browser"
      isEnabled = false
      setOnClickListener {
        val url = externalUrl?.takeIf(::webUrl) ?: return@setOnClickListener
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)) }
          .onFailure { Toast.makeText(this@BrowserActivity, "Could not open the browser.", Toast.LENGTH_LONG).show() }
      }
    }
    val close = Button(this).apply { text = "Done"; setOnClickListener { finish() } }
    val bar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      val iconWidth = (48 * resources.displayMetrics.density).toInt()
      addView(address, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      addView(reload, LinearLayout.LayoutParams(iconWidth, LinearLayout.LayoutParams.WRAP_CONTENT))
      addView(external, LinearLayout.LayoutParams(iconWidth, LinearLayout.LayoutParams.WRAP_CONTENT))
      addView(close)
    }
    page = WebView(this).apply {
      // Before anything else touches this WebView: its profile cannot change once used.
      if (profiles) {
        ProfileStore.getInstance().getOrCreateProfile(id)
        WebViewCompat.setProfile(this, id)
      }
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      // Remote content gets no app bridges: this WebView has none, and it stays in this activity.
      webViewClient = object : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
          if (!address.hasFocus()) address.setText(url)
          externalUrl = url
          external.isEnabled = webUrl(url)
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

  // Forgets sessions the app reported gone. A computer the app never reported keeps its profiles.
  private fun sweep(saved: SharedPreferences, current: String, profiles: Boolean) {
    val live = runCatching { JSONObject(File(filesDir, LIVE).readText()) }.getOrNull()
    val edit = saved.edit()
    val pending = saved.getStringSet(PENDING, emptySet()).orEmpty().toMutableSet()
    for ((key, value) in saved.all) {
      // Pages saved per "host|session" before profiles existed.
      if (key.startsWith("last:") && "|" in key) edit.remove(key)
      if (live == null || !key.startsWith("profile:") || key == current) continue
      val (computer, session) = key.removePrefix("profile:").split("|", limit = 2)
      val sessions = live.optJSONArray(computer) ?: continue
      if ((0 until sessions.length()).any { sessions.optString(it) == session }) continue
      val id = value as? String ?: continue
      // Unlink first, as the iPhone does: a new session with the same id gets a fresh profile
      // even while this one waits to be deleted.
      edit.remove(key).remove("last:$id")
      pending += id
    }
    // WebView refuses to delete a profile this process has already loaded. Android ends the
    // idle browser process soon enough, and a later open deletes it then.
    if (profiles) pending.removeAll { runCatching { ProfileStore.getInstance().deleteProfile(it) }.isSuccess }
    else pending.clear()
    edit.putStringSet(PENDING, pending).apply()
  }

  private fun go(text: String) {
    val url = text.trim().let { if ("://" in it) it else "http://$it" }
    val scheme = runCatching { URI(url).scheme }.getOrNull()
    if (scheme != "http" && scheme != "https") return
    externalUrl = url
    external.isEnabled = webUrl(url)
    address.clearFocus()
    page.loadUrl(url)
  }

  private fun webUrl(url: String): Boolean = runCatching {
    val parsed = URI(url)
    (parsed.scheme.equals("http", true) || parsed.scheme.equals("https", true)) &&
      parsed.host != null && parsed.userInfo == null &&
      url.none { it.isWhitespace() || it == '\\' }
  }.getOrDefault(false)

  override fun onBackPressed() {
    if (::page.isInitialized && page.canGoBack()) page.goBack() else super.onBackPressed()
  }

  override fun onDestroy() {
    if (::page.isInitialized) page.destroy()
    super.onDestroy()
  }
}
