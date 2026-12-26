package expo.modules.pipmode

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.os.Build
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.core.util.Consumer
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.roundToInt

/**
 * ピクチャーインピクチャー (PiP) の最小ブリッジ。
 *
 * Android 12 (API 31) 以降で使える。
 * `PictureInPictureParams` を組み立てて、現在の Activity を小窓へ移行させる。
 */
class PipModeModule : Module() {
  /** 小窓の標準アスペクト比 (16:9)。 */
  private val defaultAspectRatio = 16.0 / 9.0

  /** リスナーを登録済みのアクティビティ (重複登録防止 / 解除用)。 */
  private var registeredActivity: ComponentActivity? = null

  /**
   * PiP (小窓) モードの変化を受け取るリスナー。
   *
   * `Application.ActivityLifecycleCallbacks` には PiP 用のコールバックが
   * 存在しない (EAS ビルドで `overrides nothing` になった原因) ため、
   * AndroidX `ComponentActivity` の
   * `addOnPictureInPictureModeChangedListener()` を使う
   * (expo-video と同じ正攻法)。
   */
  private val pipModeChangedListener =
    object : Consumer<PictureInPictureModeChangedInfo> {
      override fun accept(value: PictureInPictureModeChangedInfo) {
        sendEvent(
          "onPipModeChanged",
          mapOf("isInPictureInPictureMode" to value.isInPictureInPictureMode),
        )
      }
    }

  /** 現在のアクティビティへ PiP リスナーを登録する (冪等)。 */
  private fun registerPipModeListenerIfNeeded() {
    if (registeredActivity != null) return
    val activity = appContext.currentActivity as? ComponentActivity ?: return
    activity.addOnPictureInPictureModeChangedListener(pipModeChangedListener)
    registeredActivity = activity
  }

  /** PiP リスナーを解除する (未登録でも安全)。 */
  private fun unregisterPipModeListener() {
    registeredActivity?.removeOnPictureInPictureModeChangedListener(pipModeChangedListener)
    registeredActivity = null
  }

  /**
   * 小窓へ移行する。
   *
   * PiP の画面比は 1:2.39 〜 2.39:1 に収める必要があるため、
   * 指定された値はこの範囲へ丸めてから使う。
   *
   * `Activity.enterPictureInPictureMode()` は UI スレッドから呼ぶ必要があるため、
   * 呼び出し側は `runOnQueue(Queues.MAIN)` を指定する。
   */
  private fun enterPip(aspectRatio: Double?): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      return false
    }

    val activity = appContext.currentActivity ?: return false
    val context = appContext.reactContext ?: return false

    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
      return false
    }

    val ratio = (aspectRatio ?: defaultAspectRatio).coerceIn(1.0 / 2.39, 2.39)
    val scale = 1000
    val params = PictureInPictureParams.Builder()
      .setAspectRatio(Rational((ratio * scale).roundToInt(), scale))
      .setAutoEnterEnabled(false)
      .setSeamlessResizeEnabled(true)
      // OS が小窓の上に勝手に出す「前へ / 再生 / 次へ」のシステム
      // メディアボタンを完全に消す (ナビ中は曲操作 UI を出さない)。
      .setActions(emptyList())
      .build()

    return activity.enterPictureInPictureMode(params)
  }

  override fun definition() = ModuleDefinition {
    Name("PipMode")

    Events("onPipModeChanged")

    OnCreate {
      // モジュール生成時に Activity が既に手前にあるケースに対応。
      registerPipModeListenerIfNeeded()
    }

    OnActivityEntersForeground {
      // Activity の作り直し (回転・復帰) 後も検知を続けるため登録し直す。
      // (登録済みなら no-op)
      registerPipModeListenerIfNeeded()
    }

    OnActivityDestroys {
      // 破棄される Activity への参照を確実に手放す。
      unregisterPipModeListener()
    }

    OnDestroy {
      unregisterPipModeListener()
    }

    /** この端末が PiP に対応しているか (Android 12 以降)。 */
    Function("isSupported") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        return@Function false
      }
      val context = appContext.reactContext ?: return@Function false
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    }

    /** いま小窓 (PiP) 表示中かどうか。 */
    Function("isInPictureInPictureMode") {
      val activity = appContext.currentActivity ?: return@Function false
      activity.isInPictureInPictureMode
    }

    /** 小窓モードへ移行する。失敗したら `false`。 */
    AsyncFunction("enterPictureInPictureMode") { aspectRatio: Double? ->
      enterPip(aspectRatio)
    }.runOnQueue(Queues.MAIN)
  }
}
