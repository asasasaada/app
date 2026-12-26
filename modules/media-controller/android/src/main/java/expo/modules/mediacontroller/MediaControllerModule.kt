package expo.modules.mediacontroller

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.view.KeyEvent
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream

/**
 * 外部メディア制御 (Spotify / YouTube Music など) の最小ブリッジ。
 *
 * **2 つの役割**
 *
 * 1. **メディア操作送信** (`dispatchMediaKey`)
 *    - 取得できた外部アプリの `MediaController` へ `TransportControls`
 *      で **直接操作** (play / pause / skipToNext / skipToPrevious / stop)。
 *    - セッションが取得できないとき (Netflix など、または権限が無いとき) は
 *      **フォールバック** として `AudioManager.dispatchMediaKeyEvent()` に
 *      `KEYCODE_MEDIA_PLAY_PAUSE` / `KEYCODE_MEDIA_NEXT` /
 *      `KEYCODE_MEDIA_PREVIOUS` を流す。これで動画・音楽アプリ全般を操作できる。
 *    - どちらの経路でも **自分自身のセッションへは送らない**
 *      (自アプリの音声ガイダンスが stop されないようにするため)。
 *
 * 2. **再生状態の取得** (`getExternalPlayback`)
 *    `MediaSessionManager.getActiveSessions()` で
 *    「今、音楽を再生している他アプリ」を探し、
 *    再生中かどうか (`isPlaying`) とアルバムアート (Base64 PNG) を返す。
 *    ここでも **自アプリは必ずリストから除外** する。
 *
 * `getActiveSessions()` は
 * `android.permission.MEDIA_CONTENT_CONTROL` (システム専用) または
 * 通知リスナー権限が必要。権限が無い場合は空リストが返るため、
 * その場合は `isPlaying = false` (表示上「再生していない」) を返す。
 *
 * 通知リスナー権限の状態確認と許可導線として
 * `isNotificationAccessGranted()` / `openNotificationListenerSettings()`
 * も提供する (実体は `VeloMediaListenerService`。
 * マニフェスト登録は `android/src/main/AndroidManifest.xml` が担当)。
 *
 * JS からは
 * `MediaController.dispatchMediaKey('playPause')` /
 * `MediaController.getExternalPlayback()` として呼べる。
 */
class MediaControllerModule : Module() {
  private val audioManager: AudioManager?
    get() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  /** 操作名 → メディアキーの keyCode。 */
  private fun keyCodeFor(command: String): Int? = when (command) {
    "playPause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
    "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
    "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
    "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
    "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
    "stop" -> KeyEvent.KEYCODE_MEDIA_STOP
    else -> null
  }

  /**
   * 自アプリのメディアセッションを「操作対象」から除外するか。
   *
   * ナビ音声ガイダンス用に OS が一時的にセッションを作ることがあるが、
   * そこへメディアキーを送ると音声が stop してしまう。
   * そのため、常に自パッケージのセッションは除外する。
   */
  private fun isOwnPackage(packageName: String?): Boolean {
    val context = appContext.reactContext ?: return false
    return packageName != null && packageName == context.packageName
  }

  /**
   * 通知リスナー権限などを持つ ComponentName。
   *
   * `getActiveSessions()` には「自分を表す通知リスナーの ComponentName」を渡す。
   * 自アプリには実在する `VeloMediaListenerService` を宣言してあるので、
   * ユーザーが「通知へのアクセス」を許可していればアクティブな
   * MediaController が取得できる。許可が無いときは空リスト / SecurityException
   * になるため両方に備える。
   */
  private fun activeControllers(): List<android.media.session.MediaController> {
    val context = appContext.reactContext ?: return emptyList()
    return try {
      val manager =
        context.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
          ?: return emptyList()
      val componentName = ComponentName(context, VeloMediaListenerService::class.java)
      manager.getActiveSessions(componentName) ?: emptyList()
    } catch (_: SecurityException) {
      emptyList()
    } catch (_: Exception) {
      emptyList()
    }
  }

  /**
   * 取得できた外部アプリの `MediaController` へ直接操作を送る。
   *
   * - 自アプリのセッションは除外する (音声ガイダンス保護)。
   * - 「再生中のセッション」を優先し、無ければ最初のアクティブセッションへ送る。
   * - セッションが 1 つも取得できない (権限が無い / Netflix などが
   *   セッションを公開していない) ときは `null` を返し、
   *   呼び出し側へメディアキー送信へのフォールバックを委ねる。
   *
   * `playPause` は現在の状態を見て `play()` / `pause()` を選ぶ。
   */
  private fun dispatchToExternalController(command: String): Boolean? {
    val controllers = activeControllers().filter { !isOwnPackage(it.packageName) }
    if (controllers.isEmpty()) return null

    // 再生中のセッションを最優先にする。無ければ先頭のアクティブセッション。
    val target = controllers.firstOrNull { controller ->
      controller.playbackState?.state == PlaybackState.STATE_PLAYING
    } ?: controllers.first()

    val controls = target.transportControls
    return try {
      when (command) {
        "playPause" -> {
          val isPlaying = target.playbackState?.state == PlaybackState.STATE_PLAYING
          if (isPlaying) controls.pause() else controls.play()
        }
        "play" -> controls.play()
        "pause" -> controls.pause()
        "stop" -> controls.stop()
        "next" -> controls.skipToNext()
        "previous" -> controls.skipToPrevious()
        else -> return null
      }
      true
    } catch (_: SecurityException) {
      // セッションを持っていても操作が許可されていないケース。
      // メディアキー送信へフォールバックさせる。
      null
    } catch (_: Exception) {
      null
    }
  }

  /**
   * Bitmap を Base64 エンコードした PNG へ変換する。
   *
   * アルバムアートはそのままでは大きすぎることがあるので、
   * 長辺 128px へ縮小してからエンコードする (JS 側は 48px 円で表示する)。
   */
  private fun bitmapToBase64Png(bitmap: Bitmap?): String? {
    if (bitmap == null) return null
    return try {
      val maxSide = 128
      val scale = minOf(
        1f,
        maxSide.toFloat() / maxOf(bitmap.width, bitmap.height).toFloat(),
      )
      val scaled = if (scale < 1f) {
        Bitmap.createScaledBitmap(
          bitmap,
          (bitmap.width * scale).toInt().coerceAtLeast(1),
          (bitmap.height * scale).toInt().coerceAtLeast(1),
          true,
        )
      } else {
        bitmap
      }
      val buffer = ByteArrayOutputStream()
      scaled.compress(Bitmap.CompressFormat.PNG, 90, buffer)
      Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP)
    } catch (_: Exception) {
      null
    }
  }

  override fun definition() = ModuleDefinition {
    Name("MediaController")

    OnCreate {
      // モジュール生成時に何もしない (必要な処理は Function 呼び出し時に都度行う)。
    }

    /** この端末でメディアキー操作が使えるか。 */
    Function("isSupported") {
      audioManager != null
    }

    /**
     * 通知リスナー権限 (「通知へのアクセス」) が許可済みか。
     *
     * 許可されていれば `getActiveSessions()` で曲情報・ジャケットが
     * 取れる。判定には `NotificationManager.isNotificationListenerAccessGranted()`
     * (自アプリの `VeloMediaListenerService` が有効か) を使う。
     */
    Function("isNotificationAccessGranted") {
      val context = appContext.reactContext ?: return@Function false
      try {
        val manager =
          context.getSystemService(Context.NOTIFICATION_SERVICE)
            as? android.app.NotificationManager ?: return@Function false
        manager.isNotificationListenerAccessGranted(
          ComponentName(context, VeloMediaListenerService::class.java),
        )
      } catch (_: Exception) {
        false
      }
    }

    /**
     * 「通知へのアクセス」設定画面を開く。
     *
     * ジャケット画像・曲名の表示にはこの許可が必要。ユーザーに
     * 許可してもらうための導線 (UI のリンクから呼ぶ)。
     */
    Function("openNotificationListenerSettings") {
      val context = appContext.reactContext ?: return@Function false
      return@Function try {
        val intent = android.content.Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
      } catch (_: Exception) {
        false
      }
    }

    /**
     * メディア操作を 1 回送る。
     *
     * 1. **セッション直接操作** — `MediaSessionManager` で取得できた
     *    外部アプリの `MediaController` (自アプリは除外) へ
     *    `TransportControls` (`play()` / `pause()` / `skipToNext()` /
     *    `skipToPrevious()` / `stop()`) を直接呼ぶ。
     *    Spotify や YouTube Music などセッションが取得できるアプリでは
     *    この経路が最も確実に届く。
     * 2. **フォールバック: メディアキー送信** — セッションが取得できない
     *    (Netflix などセッションを隠すアプリ、または通知リスナー権限が
     *    無いとき) は、Android 標準の
     *    `AudioManager.dispatchMediaKeyEvent()` に
     *    `KEYCODE_MEDIA_PLAY_PAUSE` / `KEYCODE_MEDIA_NEXT` /
     *    `KEYCODE_MEDIA_PREVIOUS` を流す。OS が最前面の
     *    メディアアプリ (動画アプリを含む) へ操作を届ける。
     *
     * メディアキーは押下 (ACTION_DOWN) と抬起 (ACTION_UP) の 2 つを
     * 送らないとキー-press として扱われないので、必ず 2 つ続けて投げる。
     */
    Function("dispatchMediaKey") { command: String ->
      // まずセッション直接操作を試す (取得できなければ null)。
      val direct = dispatchToExternalController(command)
      if (direct != null) {
        return@Function direct
      }

      // フォールバック: メディアキーイベントを OS へ流す。
      val manager = audioManager
      if (manager == null) {
        return@Function false
      }

      val keyCode = keyCodeFor(command)
      if (keyCode == null) {
        return@Function false
      }

      // KeyEvent は (downTime, eventTime, action, code, repeat) の形だけが存在する。
      // repeat は 0 (押しっぱなしではない 1 回目の押下) を指定する。
      val now = SystemClock.uptimeMillis()
      manager.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0))
      manager.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0))
      true
    }

    /**
     * 外部メディアアプリの再生状態を取得する。
     *
     * - 自アプリのセッションは除外する。
     * - 「再生中のセッション」を優先し、無ければ「最も新しいアクティブセッション」を使う。
     * - 戻り値は `Map`:
     *   - `isPlaying: Boolean` — 今そのアプリが音楽を再生しているか。
     *   - `albumArt: String?` — Base64 エンコードした PNG (長辺 128px)。
     *   - `albumArtUri: String?` — アルバムアートの URI (あれば)。
     *   - `title / artist / album: String?` — 曲情報 (あれば)。
     *   - `packageName: String?` — 再生しているアプリのパッケージ名。
     */
    Function("getExternalPlayback") {
      val context = appContext.reactContext ?: return@Function emptyMap<Any, Any>()
      val controllers = activeControllers()
        .filter { !isOwnPackage(it.packageName) }

      if (controllers.isEmpty()) {
        return@Function emptyMap<Any, Any>()
      }

      // 再生中 (STATE_PLAYING) のセッションを優先する。
      val active = controllers.firstOrNull { controller ->
        controller.playbackState?.state == PlaybackState.STATE_PLAYING
      } ?: controllers.first()

      val metadata = active.metadata
      val playbackState = active.playbackState

      val albumArt = metadata?.let { meta ->
        bitmapToBase64Png(
          meta.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: meta.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: meta.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON),
        )
      }

      mapOf(
        "isPlaying" to (playbackState?.state == PlaybackState.STATE_PLAYING),
        "albumArt" to albumArt,
        "albumArtUri" to metadata?.getString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI),
        "title" to metadata?.getString(MediaMetadata.METADATA_KEY_TITLE),
        "artist" to metadata?.getString(MediaMetadata.METADATA_KEY_ARTIST),
        "album" to metadata?.getString(MediaMetadata.METADATA_KEY_ALBUM),
        "packageName" to active.packageName,
      )
    }
  }
}
