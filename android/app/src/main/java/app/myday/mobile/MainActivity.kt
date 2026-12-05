package app.myday.mobile

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.webkit.GeolocationPermissions
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val prefs by lazy { getSharedPreferences("myday", MODE_PRIVATE) }
    private val defaultUrl = "https://hazemm111.github.io/my-day/"
    private var geoCallback: GeolocationPermissions.Callback? = null
    private var geoOrigin: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.databaseEnabled = true
        web.settings.allowFileAccess = false
        web.settings.javaScriptCanOpenWindowsAutomatically = false
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                if (url.startsWith("https://") && (url.contains("github.io") || url.contains("vercel.app"))) return false
                if (url.startsWith("https://") || url.startsWith("mailto:")) {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    return true
                }
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                    checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false)
                } else {
                    geoOrigin = origin
                    geoCallback = callback
                    requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 41)
                }
            }
        }
        if (prefs.getString("url", null) == null) showSetup() else loadSaved()
    }

    private fun showSetup() {
        val input = EditText(this).apply {
            setSingleLine(true)
            setText(defaultUrl)
            hint = "https://your-project.vercel.app/"
        }
        AlertDialog.Builder(this)
            .setTitle("MY DAY")
            .setMessage("Укажи адрес сайта. Для ИИ используй адрес проекта на Vercel.")
            .setView(input)
            .setCancelable(false)
            .setPositiveButton("Открыть") { _, _ ->
                var url = input.text.toString().trim()
                if (!url.startsWith("https://")) url = "https://$url"
                if (!url.endsWith("/")) url += "/"
                if (url.startsWith("https://")) {
                    prefs.edit().putString("url", url).apply()
                    web.loadUrl(url)
                } else {
                    Toast.makeText(this, "Нужен HTTPS-адрес", Toast.LENGTH_LONG).show()
                    showSetup()
                }
            }
            .setNeutralButton("Настроить позже") { _, _ -> web.loadUrl(defaultUrl) }
            .show()
    }

    private fun loadSaved() { web.loadUrl(prefs.getString("url", defaultUrl) ?: defaultUrl) }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 41) {
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            geoCallback?.invoke(geoOrigin, granted, false)
            geoCallback = null
            geoOrigin = null
        }
    }

    override fun onBackPressed() {
        if (::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }
}
