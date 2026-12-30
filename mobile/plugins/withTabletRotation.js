// Android: phones stay in portrait (app.json), tablets and unfolded foldables turn freely.
// The manifest knows one orientation for every device, so the activity asks for the other one.
const { withMainActivity, withAndroidManifest, AndroidConfig } = require('expo/config-plugins')

const MARK = 'freeRotationOnTablets'

module.exports = function withTabletRotation(config) {
  config = withAndroidManifest(config, cfg => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults)
    // Without it, folding the phone or resizing the window restarts the app.
    const changes = new Set((activity.$['android:configChanges'] || '').split('|').filter(Boolean))
    ;['orientation', 'screenSize', 'smallestScreenSize', 'screenLayout'].forEach(x => changes.add(x))
    activity.$['android:configChanges'] = [...changes].join('|')
    return cfg
  })
  return withMainActivity(config, cfg => {
    let s = cfg.modResults.contents
    if (s.includes(MARK)) return cfg
    const before = s
    s = s.replace('import android.os.Build\n', 'import android.content.pm.ActivityInfo\nimport android.content.res.Configuration\nimport android.os.Build\n')
    s = s.replace(/(\n\s*)super\.onCreate\(null\)\n\s*\}\n/, `$1${MARK}(resources.configuration)$1super.onCreate(null)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ${MARK}(newConfig)
  }

  private fun ${MARK}(c: Configuration) {
    val want = if (c.smallestScreenWidthDp >= 600) ActivityInfo.SCREEN_ORIENTATION_FULL_USER else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    if (requestedOrientation != want) requestedOrientation = want
  }
`)
    if (!s.includes(`${MARK}(newConfig)`) || !s.includes('import android.content.res.Configuration') || s === before) throw new Error('withTabletRotation: MainActivity.kt is not what it used to be')
    cfg.modResults.contents = s
    return cfg
  })
}
