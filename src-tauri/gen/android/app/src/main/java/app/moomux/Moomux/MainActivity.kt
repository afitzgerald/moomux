package app.moomux.Moomux

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.util.UUID

class MainActivity : TauriActivity() {
  private var appearanceReply: JavaScriptReplyProxy? = null
  // Settings → Appearance: "system", "light" or "dark". The bars follow it.
  private var appearanceSetting = "system"
  private var scannerReply: JavaScriptReplyProxy? = null
  private var scanning = false
  // moomux:// links tapped outside the app, held until the page subscribes.
  private val pairingLinks = ArrayDeque<String>()
  private var linksReply: JavaScriptReplyProxy? = null

  // Registered during construction, as ComponentActivity requires. The page
  // resolves one pending scan per reply, so every outcome must post exactly once.
  private val scanPairingQR = registerForActivityResult(ScanContract()) { result ->
    scanning = false
    val reply = scannerReply ?: return@registerForActivityResult
    val text = result.contents
    val answer = JSONObject()
    when {
      text != null -> answer.put("text", text)
      // Keep the denial beside the manual address form.
      ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) !=
        PackageManager.PERMISSION_GRANTED ->
        answer.put("error", "Camera access is off. Allow camera access in Settings, " +
          "or enter the address manually.")
      else -> answer.put("cancelled", true)
    }
    reply.postMessage(answer.toString())
  }

  // Needs-input notifications, asked for once, as the iPhone does on first launch.
  private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Before the page loads: its first computer sync writes the refresh store. The same sync
    // schedules or cancels the job (moomuxAndroidRefresh below).
    PhoneRefresh.configure(filesDir.path)
    super.onCreate(savedInstanceState)
    // An edge-to-edge window does not resize for the keyboard, so the page sat under it and its key bar
    // was hidden. While the keyboard is up, its height is the one bottom inset: pad the content by it
    // and hand the page the system bars with their bottom removed, so nothing is padded twice. Every
    // dispatch recomputes this, so it also holds after the app returns from the background.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val keyboard = ime > bars.bottom
      view.setPadding(0, 0, 0, if (keyboard) ime else 0)
      if (!keyboard) insets
      else WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(bars.left, bars.top, bars.right, 0))
        .build()
    }
    // The launch intent, then every later one. The listener avoids overriding
    // onNewIntent, which the generated TauriActivity owns.
    queuePairingLink(intent)
    PhoneRefresh.open(intent)
    addOnNewIntentListener { later ->
      queuePairingLink(later)
      flushPairingLinks()
      PhoneRefresh.open(later)
    }
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this,
        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
  }

  override fun onResume() {
    super.onResume()
    PhoneRefresh.onScreen = true
    // The list shows what needs input now; drop banners from while the app was away.
    PhoneRefresh.cancelAll(this)
  }

  override fun onPause() {
    PhoneRefresh.onScreen = false
    super.onPause()
  }

  // Only our own pairing links are carried over, and only as text: the page
  // revalidates each one and asks before connecting. Nothing is ever opened.
  private fun queuePairingLink(intent: Intent?) {
    val link = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return
    if (!"moomux".equals(link.scheme, ignoreCase = true)) return
    if (!"connect".equals(link.host, ignoreCase = true)) return
    if (pairingLinks.size < 8) pairingLinks.addLast(link.toString())
  }

  // A subscribe always gets an answer, even an empty one, so a first run knows
  // no launch link is waiting before it opens the camera (pairing.js).
  private fun flushPairingLinks(always: Boolean = false) {
    val reply = linksReply ?: return
    if (pairingLinks.isEmpty() && !always) return
    val batch = JSONArray()
    while (pairingLinks.isNotEmpty()) batch.put(pairingLinks.removeFirst())
    reply.postMessage(batch.toString())
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // Added after WryActivity's history callback, so it runs first. The page
    // closes its open menu or top sheet (ui/android-back.js); otherwise the old Back runs.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("window.moomuxAndroidBack?.() === true") { handled ->
          if (handled == "true") return@evaluateJavascript
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
        }
      }
    })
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
    // Without a camera (for example on Android TV) the page only offers manual entry.
    if (hasPairingCamera()) {
      installPairingScanner(webView, app)
    }
    // Links the app was launched with, and any that arrive while it runs. A
    // reloaded document subscribes again and collects whatever is still queued.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidLinks", app) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame || message.data != "subscribe") return@addWebMessageListener
      linksReply = reply
      flushPairingLinks(always = true)
    }
    // Terminal copies (OSC 52). WebView refuses navigator.clipboard without a user gesture.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidClipboard", app) { _, message, _, isMainFrame, _ ->
      val text = message.data
      if (isMainFrame && !text.isNullOrEmpty()) {
        getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Terminal", text))
      }
    }
    // A tap under the finger as the chat's mic starts and stops listening (haptic.rs on iPhone).
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidHaptic", app) { _, message, _, isMainFrame, _ ->
      if (!isMainFrame) return@addWebMessageListener
      val release = message.data == "release" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1
      webView.performHapticFeedback(if (release) HapticFeedbackConstants.VIRTUAL_KEY_RELEASE else HapticFeedbackConstants.VIRTUAL_KEY)
    }
    // The key bar's Paste. WebView has no permission to grant navigator.clipboard reads.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidPaste", app) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame || message.data != "read") return@addWebMessageListener
      val clip = getSystemService(ClipboardManager::class.java)?.primaryClip
      reply.postMessage(clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString() ?: "")
    }
    // Banners for sessions that start waiting while the app is open (phone_refresh.rs).
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidNotices", app) { _, message, _, isMainFrame, _ ->
      val notices = message.data
      if (isMainFrame && notices != null) PhoneRefresh.post(this, notices)
    }
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidRefresh", app) { _, message, _, isMainFrame, _ ->
      if (!isMainFrame) return@addWebMessageListener
      if (message.data == "schedule") PhoneRefresh.schedule(this) else PhoneRefresh.cancel(this)
    }
    // Opening a session that waits for input. WebView raises the keyboard for a tap, not a script focus.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidKeyboard", app) { _, message, _, isMainFrame, _ ->
      if (isMainFrame && message.data == "show") webView.post {
        WindowCompat.getInsetsController(window, webView).show(WindowInsetsCompat.Type.ime())
      }
    }
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidTerminalPreview", app) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame) return@addWebMessageListener
      val answer = JSONObject()
      try {
        val request = JSONObject(message.data ?: "")
        answer.put("id", request.getLong("id"))
        when {
          // Whether an app opens mergeright://open links: the page offers MergeRight only then.
          request.has("probe") -> answer.put("installed", packageManager.resolveActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse("mergeright://open")), 0) != null)
          request.has("url") -> openTerminalUrl(request.getString("url"))
          request.has("interactive") -> request.getJSONObject("interactive").let {
            showInteractiveHtml(this, it.getString("name"), it.getString("html")) {
              webView.evaluateJavascript("window.dispatchEvent(new Event('moomux-preview-done'))", null)
            }
          }
          // A dev-server link, or the More sheet's Browser: the in-app browser (BrowserActivity).
          request.has("browser") -> request.getJSONObject("browser").let {
            require(BrowserActivity.proxyHost(it.getString("host")) != null)
            val url = it.optString("url").ifEmpty { null }?.let { url -> requireNotNull(TerminalPreview.webUrl(url)) }
            BrowserActivity.open(this, it.getString("host"), it.getString("session"), url)
          }
          // The computer's live sessions: the in-app browser drops the profiles of the others.
          request.has("sweep") -> request.getJSONObject("sweep").let {
            BrowserActivity.recordLive(this, it.getString("host"), it.getJSONArray("sessions"))
          }
          else -> openTerminalPdf(request.getString("name"), request.getString("data"), request.optBoolean("text"))
        }
      } catch (error: ActivityNotFoundException) {
        answer.put("error", "No installed Android app can open this link or PDF.")
      } catch (error: Exception) {
        answer.put("error", "Unable to open this terminal link or PDF.")
      }
      reply.postMessage(answer.toString())
    }
  }

  private fun hasPairingCamera(): Boolean = try {
    // Listing camera IDs does not require the user's camera permission.
    getSystemService(CameraManager::class.java)?.cameraIdList?.isNotEmpty() == true
  } catch (_: CameraAccessException) {
    false
  }

  private fun installPairingScanner(webView: WebView, origins: Set<String>) {
    // ZXing is self-contained: no Play Services, and it scans offline.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidScanner", origins) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame || message.data != "scan") return@addWebMessageListener
      if (scanning) {
        // Never retarget the live scan's reply: its result still has to land.
        reply.postMessage(JSONObject().put("error", "A scan is already in progress.").toString())
        return@addWebMessageListener
      }
      scannerReply = reply
      scanning = true
      try {
        scanPairingQR.launch(
          ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt("Run moomux pair on your computer and scan the code.")
            .setBeepEnabled(false)
            .setOrientationLocked(false)
            .addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false)
        )
      } catch (error: Exception) {
        scanning = false
        reply.postMessage(JSONObject().put("error", "Could not open the scanner.").toString())
      }
    }
  }

  private fun openTerminalUrl(url: String) {
    val target = URI(url)
    // MergeRight's own links, built by the page (ui/mergeright-link.js); everything else is web.
    if (target.scheme == "mergeright") {
      require(target.host == "open" && target.userInfo == null)
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target.toASCIIString())))
      return
    }
    // The same check as the iPhone's links (web_url.rs).
    val web = requireNotNull(TerminalPreview.webUrl(url))
    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(web)).addCategory(Intent.CATEGORY_BROWSABLE))
  }

  private fun openTerminalPdf(name: String, data: String, text: Boolean = false) {
    val maxBytes = 8 * 1024 * 1024
    require(data.length <= (maxBytes + 2) / 3 * 4)
    val bytes = Base64.decode(data, Base64.NO_WRAP)
    val magic = "%PDF-".toByteArray()
    // A text copy has no magic number: the page already decoded it as UTF-8.
    require(if (text) bytes.size <= maxBytes else bytes.size in magic.size..maxBytes && magic.indices.all { bytes[it] == magic[it] })

    val previews = File(cacheDir, "terminal-previews")
    // Readers may still need the file after we resume; clear old copies on a later open.
    val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000
    previews.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.deleteRecursively() }
    val dir = File(previews, UUID.randomUUID().toString())
    val file = File(dir, TerminalPreview.safeName(name, if (text) "txt" else "pdf"))
    try {
      check(dir.mkdirs())
      file.writeBytes(bytes)
      val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
      startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, if (text) "text/plain" else "application/pdf")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    } catch (error: Exception) {
      dir.deleteRecursively()
      throw error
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

// The rules every platform shares: a preview copy's file name (safe_name.rs) and the web
// links the app opens (web_url.rs).
object TerminalPreview {
  init { System.loadLibrary("moomux_app") }

  @JvmStatic external fun safeName(name: String, ext: String): String
  @JvmStatic external fun webUrl(url: String): String?
}
