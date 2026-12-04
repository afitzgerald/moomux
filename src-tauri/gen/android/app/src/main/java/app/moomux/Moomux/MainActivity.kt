package app.moomux.Moomux

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraManager
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject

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

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // The launch intent, then every later one. The listener avoids overriding
    // onNewIntent, which the generated TauriActivity owns.
    queuePairingLink(intent)
    addOnNewIntentListener { later ->
      queuePairingLink(later)
      flushPairingLinks()
    }
  }

  // Only our own pairing links are carried over, and only as text: the page
  // revalidates each one and asks before connecting. Nothing is ever opened.
  private fun queuePairingLink(intent: Intent?) {
    val link = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return
    if (!"moomux".equals(link.scheme, ignoreCase = true)) return
    if (!"connect".equals(link.host, ignoreCase = true)) return
    if (pairingLinks.size < 8) pairingLinks.addLast(link.toString())
  }

  private fun flushPairingLinks() {
    val reply = linksReply ?: return
    if (pairingLinks.isEmpty()) return
    val batch = JSONArray()
    while (pairingLinks.isNotEmpty()) batch.put(pairingLinks.removeFirst())
    reply.postMessage(batch.toString())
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
    // Without a camera (for example on Android TV) the page only offers manual entry.
    if (hasPairingCamera()) {
      installPairingScanner(webView, app)
    }
    // Links the app was launched with, and any that arrive while it runs. A
    // reloaded document subscribes again and collects whatever is still queued.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidLinks", app) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame || message.data != "subscribe") return@addWebMessageListener
      linksReply = reply
      flushPairingLinks()
    }
    // Terminal copies (OSC 52). WebView refuses navigator.clipboard without a user gesture.
    WebViewCompat.addWebMessageListener(webView, "moomuxAndroidClipboard", app) { _, message, _, isMainFrame, _ ->
      val text = message.data
      if (isMainFrame && !text.isNullOrEmpty()) {
        getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Terminal", text))
      }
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
