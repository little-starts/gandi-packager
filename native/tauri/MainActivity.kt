package org.gandipackager.player

import android.os.Bundle
import android.system.Os
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        Os.setenv("GANDI_APK", applicationInfo.sourceDir, true)
        super.onCreate(savedInstanceState)
        val config = JSONObject(assets.open("app.json").bufferedReader().use { it.readText() })
        if (config.getBoolean("fullscreen")) {
            WindowCompat.getInsetsController(window, window.decorView).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
    }
}
