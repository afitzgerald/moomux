package app.moomux.Moomux

import android.app.Activity
import android.app.Dialog
import android.view.KeyEvent
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

internal fun showInteractiveHtml(activity: Activity, name: String, html: String, dismissed: () -> Unit) {
  require(name.toByteArray().size <= 1024 && html.toByteArray().size <= 8 * 1024 * 1024 + 512)
  val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar)
  val page = WebView(activity).apply {
    settings.javaScriptEnabled = true
    settings.blockNetworkLoads = true
    settings.allowContentAccess = false
    settings.allowFileAccess = false
    webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
    }
  }
  val bar = LinearLayout(activity).apply {
    orientation = LinearLayout.HORIZONTAL
    addView(TextView(activity).apply { text = name }, LinearLayout.LayoutParams(0, -2, 1f))
    addView(Button(activity).apply {
      text = "Done"
      setOnClickListener { dialog.dismiss() }
    })
  }
  val content = LinearLayout(activity).apply {
    orientation = LinearLayout.VERTICAL
    addView(bar)
    addView(page, LinearLayout.LayoutParams(-1, 0, 1f))
  }
  dialog.setContentView(content)
  dialog.setOnKeyListener { _, keyCode, event ->
    if (keyCode != KeyEvent.KEYCODE_ESCAPE) return@setOnKeyListener false
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) dialog.dismiss()
    true
  }
  dialog.setOnDismissListener {
    page.stopLoading()
    content.removeView(page)
    page.destroy()
    dismissed()
  }
  dialog.show()
  page.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
}
