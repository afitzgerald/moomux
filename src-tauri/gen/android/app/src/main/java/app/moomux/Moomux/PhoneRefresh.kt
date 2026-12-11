package app.moomux.Moomux

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import kotlin.concurrent.thread

// Background refresh and needs-input notifications, as on the iPhone (PhoneRefresh.swift).
// The rules live in Rust (phone_refresh.rs, refresh_ledger.rs); this only schedules the
// poll, posts what it returns and hands a tapped notification back to the page.
object PhoneRefresh {
  init { System.loadLibrary("moomux_app") }

  @JvmStatic external fun configure(dir: String)
  @JvmStatic external fun poll(): String
  @JvmStatic external fun tapped(host: String, id: String)
  @JvmStatic private external fun visible(onScreen: Boolean)

  private const val JOB = 1
  private const val CHANNEL = "needs-input"
  const val EXTRA_HOST = "app.moomux.notice.host"
  const val EXTRA_ID = "app.moomux.notice.id"

  // The foreground Watch covers the screen; the job polls only while the app is away. Rust
  // records foreground snapshots only while on screen, or it would swallow what the job notifies.
  @Volatile var onScreen = false
    set(value) { field = value; visible(value) }

  // iOS's BGAppRefresh asks for 15 minutes too; Android allows no shorter period.
  fun schedule(context: Context) {
    val jobs = context.getSystemService(JobScheduler::class.java) ?: return
    if (jobs.getPendingJob(JOB) != null) return
    // A refused job only costs background refresh; it must never stop the app from opening.
    runCatching {
      jobs.schedule(JobInfo.Builder(JOB, ComponentName(context, PhoneRefreshJob::class.java))
        .setPeriodic(15 * 60 * 1000L)
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .build())
    }
  }

  // No saved computer, nothing to poll: the page asks for this when the saved set changes.
  fun cancel(context: Context) {
    context.getSystemService(JobScheduler::class.java)?.cancel(JOB)
  }

  fun open(intent: Intent?) {
    val host = intent?.getStringExtra(EXTRA_HOST) ?: return
    val id = intent.getStringExtra(EXTRA_ID) ?: return
    // Once only: a later configuration change re-delivers the same intent.
    intent.removeExtra(EXTRA_HOST)
    intent.removeExtra(EXTRA_ID)
    tapped(host, id)
  }

  fun cancelAll(context: Context) {
    context.getSystemService(NotificationManager::class.java)?.cancelAll()
  }

  fun post(context: Context, json: String) {
    val notices = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context,
        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    notices.createNotificationChannel(NotificationChannel(CHANNEL, "Needs input",
      NotificationManager.IMPORTANCE_DEFAULT))
    val result = JSONObject(json)
    val cancel = result.optJSONArray("cancel")
    for (i in 0 until (cancel?.length() ?: 0)) notices.cancel(cancel!!.getString(i), 0)
    val post = result.optJSONArray("post")
    for (i in 0 until (post?.length() ?: 0)) {
      val item = post!!.getJSONObject(i)
      val tag = item.getString("tag")
      val open = Intent(context, MainActivity::class.java)
        .putExtra(EXTRA_HOST, item.getString("host"))
        .putExtra(EXTRA_ID, item.getString("id"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val tap = PendingIntent.getActivity(context, tag.hashCode(), open,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      notices.notify(tag, 0, NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_notification)
        .setContentTitle(item.getString("title"))
        .setSubText(item.optString("subtitle").ifEmpty { null })
        .setContentText("needs input")
        .setContentIntent(tap)
        .setAutoCancel(true)
        .setNumber(result.optInt("waiting"))
        .build())
    }
  }
}

class PhoneRefreshJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    if (PhoneRefresh.onScreen) return false
    PhoneRefresh.configure(filesDir.path)
    thread {
      try {
        if (!PhoneRefresh.onScreen) PhoneRefresh.post(this, PhoneRefresh.poll())
      } finally {
        jobFinished(params, false)
      }
    }
    return true
  }

  // The poll is bounded (four seconds per computer); let it finish.
  override fun onStopJob(params: JobParameters) = false
}
