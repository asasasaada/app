package expo.modules.mediacontroller

import android.service.notification.NotificationListenerService

/**
 * 通知リスナーサービス (メディア連携の「鍵」となる権限の宛先)。
 *
 * `MediaSessionManager.getActiveSessions()` を呼ぶには
 * **通知リスナー権限** (`BIND_NOTIFICATION_LISTENER_SERVICE` を持つ
 * 有効な NotificationListenerService) が必要。
 *
 * - このサービス自体は通知を読み取らない (最小実装・何もしない)。
 * - 役割は「このアプリの通知リスナー」として OS に登録されること。
 *   ユーザーが「通知へのアクセス」設定 (`ACTION_NOTIFICATION_LISTENER_SETTINGS`)
 *   でこのアプリを許可すると、`getActiveSessions()` が
 *   Spotify / YouTube Music などのアクティブな `MediaController` を
 *   返すようになり、曲情報・ジャケット・再生操作が可能になる。
 *
 * マニフェストへの登録は `modules/media-controller/android/src/main/AndroidManifest.xml`
 * が担当する (ビルド時にアプリのマニフェストへマージされる)。
 */
class VeloMediaListenerService : NotificationListenerService()
