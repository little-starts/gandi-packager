package org.gandipackager.player

import android.os.Bundle
import android.system.Os
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {
    @androidx.annotation.Keep
    fun playerControl(action: String): Boolean {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        when (action) {
            "install" -> {
                val apk = java.io.File(cacheDir, "player-update.apk")
                val info = packageManager.getPackageArchiveInfo(apk.absolutePath, 0) ?: return false
                if (info.packageName != packageName) return false
                val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.fileprovider", apk)
                startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
            "state" -> return androidx.core.view.ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.statusBars()) == false
            "enter" -> {
                bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                bars.hide(WindowInsetsCompat.Type.systemBars())
            }
            "leave" -> bars.show(WindowInsetsCompat.Type.systemBars())
            "close" -> finish()
            "portrait" -> requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            "landscape" -> requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            "auto" -> requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            else -> return false
        }
        return true
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        Os.setenv("GANDI_APK", applicationInfo.sourceDir, true)
        super.onCreate(savedInstanceState)
        val config = JSONObject(assets.open("app.json").bufferedReader().use { it.readText() })
        if (config.getBoolean("fullscreen")) playerControl("enter")
    }
}
