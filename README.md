# PersonalNav — 完全無料・個人利用向け Android ナビアプリ

MapLibre による全画面地図の上に、状態 (`mode`) に応じたオーバーレイを重ねる構成の
Android 専用ナビゲーションアプリです。**利用料金なし**で動作します
（地図・住所検索・経路探索はすべて無料で使える公開 API を利用）。
経路検索の第一候補である **OpenRouteService (ORS)** と店舗検索の第一候補である
**Foursquare** のみ API キーが必要ですが、キーが無ければ公開 API へ自動的に
切り替わるので、キーなしでも全機能が動きます。

対象機: **Redmi 12 5G** (Android 13 / API 33, `minSdkVersion` 24 以上)

**移動手段の既定は「自転車」**です。検索結果から目的地を選ぶと必ず自転車ルート
（平均 16km/h・自動車専用道路を回避）で検索され、ルート選択画面で
「自転車 / 徒歩 / 車」を切り替えられます。

---

## 1. 機能一覧

| モード | 内容 |
| --- | --- |
| `home` | 全画面地図 + 現在地マーカー。右上に設定（歯車）ボタン、右下に「現在地へ移動」ボタン、画面最下部に片手で操作できる検索バー「どこへ行く？」+ 右端に **マイク（音声検索）** とメニューのアイコン。**ルート未設定の通常画面ではカメラが現在地を自動追従**します（起動直後から有効。指で地図をパンしたときだけ一時的に解除され、右下の「現在地へ移動」で追従へ戻ります）。**自動走行レコーディングが動作中は左下に赤い録音ドット付きの「● 記録中 2.4km」バッジ**を出し、タップで統計の確認や手動停止ができます。 |
| `searching` | 下から 70% のボトムシート。入力欄 + クリアボタン + **マイク（音声検索）**、その直下に **フィルターチップ行**（既定で選択済みの「近い順」/ トグル式の「営業中」/ 検索結果に含まれる **カテゴリチップ**（コンビニ・スーパーなど、件数が多い順で最大 4 件））、その下に短縮チップ（自宅 / 職場 / お気に入り）。結果は **現在地から近い順**に並び、各行は **左＝淡い青の丸にピンアイコン / 中央＝太字の施設名・住所・営業時間の状態 / 右＝太字の距離（例 `1.2 km`）を上に、ピル型の「経路」ボタンを下に並べた 2 段構成**。営業時間は OSM の `opening_hours` から判定し、「営業中 • 24時間営業」を緑（`#16A34A`）、「まもなく閉店」を橙で表示します。地図側には **検索候補すべての赤いピン** が並び、タップするとその店の詳細画面へ進みます。お気に入り登録は **詳細画面の☆ボタン** で行います。 |
| `place_detail` | **目的地の詳細画面（新規）**。地図は目的地のピンへ寄り、左上に 44px の丸い **「<」戻るボタン**。下部シートは 1 段目＝施設名（20px 太字）+「カテゴリ • 距離」+ 右側に **☆（お気に入り）/ ×（閉じる）** の丸ボタン、2 段目＝ **移動手段別の所要時間ピル**（単色ベクターアイコンの 車 / 自転車 / 徒歩、選択中は青塗り）、3 段目＝ **「経路」（青塗り）** と **「ナビ開始」（白地 + 青枠）** の 2 ボタン、4 段目＝詳細行（住所 + コピーアイコン → クリップボードへコピーしてトースト表示 / 営業時間 + 展開 chevron / 電話番号 + 青い「発信」→ `tel:` で発信 / **「+ 経由地に追加」**）。 |
| `arrived` | **目的地到着画面（刷新）**。ナビ中・デモ走行のいずれでも、目的地 25m 以内になるとホームへ戻らずこの画面へ移ります。上部に **56px の青い丸 + 白いチェックマーク**、**「目的地周辺に到着しました」**（20px 太字）+「施設名 • お疲れさまでした」、**3 分割の淡いカード**（走行距離 / 所要時間 / 移動手段）、全幅の青ピル **「完了」**（ホームへ戻る）、白地 + 青枠の全幅ピル（**星アイコン + 「お気に入りに追加」** / 登録済みなら「お気に入り登録済み」）。 |
| `route_select` | **OS の配色設定に追従**（ライト = 白 `#FFFFFF` / 濃紺の文字 `#0F172A` / 鮮やかな青 `#2563EB`、ダーク = 濃紺 `#1E293B` / スカイブルー `#60A5FA`）。上部フローティングバー = 左に 44px の丸い戻るボタン、中央に「現在地 → 目的地」のピル、右に**目的地の ☆ボタン**（お気に入りの登録・解除）。地図も同じテーマのスタイル（ライト = `liberty` / ダーク = `dark`）で、**選択中のルート＝アクセント色幅6px**、代替ルート＝グレー幅5px、各ルートの**異なる割合の地点**に**所要時間バッジ**（タップでルート切替、**ルート線の上へ浮かせる**）。下部シート（角丸 24px）に 1段目＝移動手段タブ（ベクターアイコン + 所要時間、選択中はアクセントのピル）、2段目＝ルート候補カード（選択中はアクセントの枠線、左に 22px の所要時間、右に通り名と「6.2 km • 08:47 到着」）、3段目＝全幅のアクセント「ナビ開始」（**長押しでデモ走行を開始**）。 |
| `navigating` | **OS の配色設定に追従**。上部にカード（角丸 18px）＝左に 48×48px のアクセント角丸四角（大きな方向矢印）、中央に大きな距離（26px 太字）と通り名、右に区切り線と「その先」プレビュー。**GPS に連動して自動でステップ送り**し（交差点に **8m 以内まで近づいた**うえで **交差点を通り過ぎた証拠**（距離が最小値から離れはじめた／次の道路へ方位が変わった／ルート上を進んで通過した）があるときだけ次の誘導へ）、残り距離・残り時間・到着予定時刻をリアルタイム更新。大きな距離は**次に向かう交差点までの直線距離**で、直進している間は必ず減少します（通り過ぎた交差点を指し続けることはありません）。**現在地アイコンは道路へ吸着**します（ルートから **35m 以内**ならポリライン上の最寄り点へ表示し、方位も道路の向きに合わせます。35m を超えた場合は逸脱として扱います）。**ルートを 35m 以上逸脱すると自動でリルート**し、バナーに「リルート中...」を表示。**目的地 25m 以内で「目的地周辺に到着しました」**を表示してナビ完了。地図右中央に 44px の丸ボタン 3 つ（現在地追従 / 音声ミュート / **PiP 小窓**）。その**上**に **メディア操作バー**（⏮ / ⏯ / ⏭）が横向きに並びます（ナビ中だけ表示）。バナーの下には**デモ走行のチップ**（デモ / 一時停止 / 1x・2x・5x）。下部は**四隅がすべて丸いフローティングカード**（角丸 24px / 左右マージン 12px / 影 elevation 8）＝上段に残り時間（アクセント + 進捗バー）/ 到着 / 残り距離、下段に「ルート変更」と「× 終了」（どちらも高さ 48px / 角丸 12px）。**右上の設定歯車は非表示**。**現在地マーカーは画面下寄り**（画面高さの 71% の位置 = 下から約 29%）に置いて、前方の道路が広く見える配置です。追従カメラは 1 秒ごとの位置更新を **950ms の等速補間**で追い、自車マーカーは **60fps のリニア補間**で動かすため、GPS の更新間隔でカクつきません。**カーナビ音声案内**（`assets/sounds/japanese_panasonic3/` の 38 個）：開始 / 手前の予告 / 交差点直前の指示 / 連続カーブ / リルート / 到着 のタイミングで鳴ります。 |
| `menu` | 項目の内容に合わせて高さを決めるボトムシート。「お気に入り」「履歴」「オフラインマップ」「🚴 走行記録（ライドログ）」「設定」の 5 項目。それぞれの項目の下に件数（登録済みのお気に入り数 / 履歴件数 / 保存済みのオフラインパック数 / 保存済みの走行記録件数）を控えめに表示。5 項目はすべてスクロールなしで一画面に収まり、リストの下に `Version 0.1.22` を控えめ表示（`fontSize: 11` / 中央揃え）。 |
| `favorites` | お気に入り画面。**自宅 / 職場 / お気に入り**の 3 区画に分けて表示。行をタップするとルート選択画面へ進み、**長押しまたはゴミ箱ボタン**で削除。現在地からの距離も表示。 |
| `history` | 履歴画面。目的地の履歴を新しい順に表示（日時 / 施設名 / 住所）。行をタップするとルート選択画面へ進み、ゴミ箱ボタンで個別削除、右上の「一括削除」でまとめて削除。 |
| `offline` | オフラインマップ画面。**現在地の周辺 (約5km四方) のダウンロード**ボタン、ダウンロード中は**進捗バーと %** を表示。保存済みのパック一覧（状態 / タイル数 / サイズ / 配色 / 保存日時）と削除ボタン。 |
| `settings` | 設定画面。**配色**（システム / ライト / ダーク）、Apple の Liquid Glass を再現した **試験的機能**（3D建物表示 / 3D地形・太陽影 / 脚力学習ETA）、**既定の移動手段**（自転車 / 徒歩 / 車）、**デモ走行の速度**（1倍 / 2倍 / 5倍）、**音声案内**（ミュート切替）、**メディアコントローラー表示**（ON/OFF）、**画面スリープ防止**（ナビ中に画面を消灯させない）、**ナビ中のPiPボタン表示**（ON/OFF）、**ナビ中の画面輝度自動調整**（ON/OFF）、**自動走行レコーディング**（ON/OFF）。変更はすべて端末へ即保存されます。 |

| `rides` | 走行記録（ライドログ）画面。一覧行は「日付 / 距離・平均速度 / 走行時間」を表示し、タップで詳細（開始・終了時刻、総距離、走行時間、平均速度、最高速度、獲得標高、記録点数 + 地図上の軌跡）へ。詳細画面から **GPX ファイル (.gpx) を `expo-sharing` で共有**（Garmin / Strava などへ書き出し可）、または記録を削除できます。 |

検索 → ルート表示 → ナビモード切り替えが基本の導線として一通り動きます。

### 検索ロジック（ジャンル検索と店名検索の分岐）

検索語によって 2 通りの方針を切り替えます。**第 1 候補は Foursquare Places API** で、
取得できないときだけ既存の Overpass / Photon / Nominatim へフォールバックします。

| 検索語 | 方針 |
| --- | --- |
| ジャンル語（コンビニ・スーパー・カフェ・駅・公園・病院・トイレ・薬局など 27 種類） | **Foursquare Places API**（`ll=現在地`、`query=英語のカテゴリ名`、`limit=20`、`sort=DISTANCE`）を先に叩き、Foursquare のカテゴリ ID で種類を絞ったうえで、**Overpass API**（半径 2.5km 以内の該当タグ全件）とマージします。 |
| それ以外（店名・施設名・住所） | **Foursquare Places API**（`ll=現在地`、`query=検索語`、`radius=2500`、`limit=20`、`sort=DISTANCE`）を先に叩き、**Overpass（半径 2.5km 以内の `name` 一致）と Photon（現在地バイアス）**とマージして、近い順にソートします。 |

- **検索は 6 秒で必ず終わります。** `usePlaceSearch` が `AbortController` を作り、
  6 秒 (`SEARCH_TIMEOUT_MS`) で強制的に打ち切ります。`finally` でローディングを
  必ず解除するので、「検索中…」のまま固まることはありません。
- Overpass 公開インスタンスは混雑で落ちることがあるため、**4 つのミラーを並列で叩いて
  最初に成功したものを採用**し（遅れたクエリは `AbortController` で中断）、全滅時のみ
  残り予算があれば 1 度再試行します。Overpass が重い場合の保険として
  **Nominatim / Photon のカテゴリ検索**を最初から並走させます。
- 検索結果には **店舗名 / 現在地からの距離 / 住所 / 電話番号 / 営業時間** を表示します。
  電話番号と営業時間は Foursquare が取れた場合だけ付きます。
- 検索は段階的に描画します。Photon の結果と Overpass の結果が届いた時点で
  先に一覧へ出し、住所は 1 件ずつ埋まるたびに更新します。結果が 1 件でも届いた時点で
  ローディングを解除します。

### Foursquare Places API の使いどころ

| 場面 | 呼び方 |
| --- | --- |
| 検索画面（ジャンル語） | `query` に**英語のカテゴリ名**（`convenience store` / `cafe` / `train station` …）、`limit=20`、`sort=DISTANCE`。**`radius` は指定しません**（Foursquare の `radius` は検索円の大きさで、半径を大きくすると一番近い施設が除外されるため）。 |
| 検索画面（店名・施設名） | `query` に検索語そのまま、`radius=2500`、`limit=20`、`sort=DISTANCE`。 |
| 地図の長押し | `radius=35`、`limit=1`、`sort=DISTANCE`（検索語なし）。半径内に施設があればその名前・営業時間・電話・住所を表示します。 |

- Foursquare の `query` は **英語のカテゴリ名と店舗名** で検索に効きます。
  そのためジャンル語は日本語のまま渡すのではなく、ジャンルごとの英訳語
  （`src/services/foursquareGenres.ts`）に置き換えて送ります。返ってきた結果は
  Foursquare のカテゴリ ID (`fsq_category_id`) で絞り、 無関係な施設を落とします。
- 店名検索では、返ってきた結果の**店名またはチェーン名**に検索語が含まれるものだけ
  残します（`FamilyMart` のように英語チェーン名は `chains` に入るため用它）。
  Foursquare は検索語が一致しないと「現在地近くの無関係な施設」を返してくるため、
  この絞り込みが必要です。
- 営業時間は Foursquare の `hours` フィールドを使います。`open_now` から「営業中」
  バッジと営業中フィルタの判定、`display` / `regular` から日本語の営業時間表記
  （例: 「月-日 0:00-24:00」）を作ります。
- **API キー未設定 / 通信エラー / 429（月次上限）/ 401（認証エラー）のときは、
  一切例外を投げずに Overpass / Photon / 国土地理院へ静かに切り替えます。**
  `hours` は Premium 専用のフィールドで、Pro プランでは 429 になるため、
  429 / 400 が返ったときは `hours` だけを外して自動で再試行します。


---

## 2. ディレクトリ構成

```
app/
├─ App.tsx                     SafeAreaProvider → MapScreen
├─ app.json                    Expo 設定 + config plugins
├─ index.ts                    エントリポイント
├─ metro.config.js             Metro 設定（assetExts に 'ogg' を追加して音声を読めるようにする）
├─ assets/                     アイコン画像 + ルート所要時間バッジの PNG
│                              （route-badge-{light,dark}[-active].png）
│                              + 走行記録のフォアグラウンド通知用アイコン
│                              （foreground-service-icon.png / 96x96 白抜き）
│  └─ sounds/japanese_panasonic3/  カーナビ音声 38 個 (.ogg)
├─ modules/                    ローカルのネイティブモジュール (autolinking で自動検出)
│  ├─ media-controller/        外部メディア制御 (Spotify などの再生操作)
│  │  ├─ expo-module.config.json
│  │  ├─ android/src/main/java/expo/modules/mediacontroller/MediaControllerModule.kt
│  │  └─ src/                  JS 側の型付きラッパ (MediaController.types.ts など)
│  └─ pip-mode/                ピクチャーインピクチャー (PiP)
│     ├─ expo-module.config.json
│     ├─ app.plugin.js         MainActivity に PiP 用属性を足す config plugin
│     ├─ android/src/main/java/expo/modules/pipmode/PipModeModule.kt
│     └─ src/                  JS 側の型付きラッパ
├─ scripts/
│  ├─ bump-version.mjs        app.json / package.json の patch を同時に bump
│  ├─ generate-badge-assets.mjs 所要時間バッジの PNG 生成（外部依存なし）
│  ├─ check-navigation.ts     ナビ進行ロジック (自動ステップ送り・残り時間) の検証
│  ├─ check-ride-recorder.ts  走行記録の状態機械 (開始/停止・距離・標高) の検証
│  ├─ check-smooth-position.ts 60fps 位置補間 (requestAnimationFrame) の検証
│  ├─ check-gpx.ts            GPX 書き出し (gpx.ts) の検証
│  ├─ check-brightness.ts     画面輝度 (ナビ用・省電力用) の判定の検証
│  └─ check-demo-drive.ts     デモ走行のシミュレーション（到着までの一連の流れ）
├─ types/
│  └─ assets.d.ts             *.png / *.ogg の import 型宣言
└─ src/
   ├─ config.ts                外部サービス URL・カメラ設定などの全設定値
   ├─ types.ts                 AppMode / SearchResult / RoutePlan / NavProgress など
   ├─ theme.ts                 ライト/ダークの配色（AppPalette）・余白・影
   ├─ assets/
   │  └─ voiceAssets.ts        音声 38 個の require マッピング + VoiceKey 型
   ├─ components/
   │  ├─ MapCanvas.tsx         MapLibre 本体（ルート描画・バッジ・ピン・カメラ制御）
   │  ├─ CurrentLocationMarker.tsx 現在地マーカー（通常時 / ルート案内中の 2 パターン）
   │  ├─ BottomSheet.tsx       Animated + PanResponder のみで作ったシート
   │  ├─ SearchBar.tsx         画面最下部の検索バー
   │  ├─ SearchSheet.tsx       検索シート（入力・フィルターチップ・結果一覧）
   │  ├─ PlaceDetailSheet.tsx  目的地詳細シート（所要時間ピル・詳細行・経由地追加）
   │  ├─ ArrivedSheet.tsx      目的地到着シート（到着合図・走行統計・完了）
   │  ├─ MapBackButton.tsx     地図左上の丸い戻るボタン
   │  ├─ ToastHost.tsx         画面上部のトースト（住所コピーなど）
   │  ├─ LocationButton.tsx    「現在地へ移動」ボタン（追従状態をアイコン色で表示）
   │  ├─ SettingsButton.tsx    右上部の設定（歯車）ボタン
   │  ├─ RouteTopBar.tsx       ルート選択の上部バー（戻る + 現在地→目的地）
   │  ├─ RoutePlanSheet.tsx    ルート選択の下部シート（手段タブ / 候補 / ナビ開始）
   │  ├─ NavBanner.tsx         次の操作の案内バナー（リルート中 / 到着表示もここ）
   │  ├─ NavDemoControls.tsx   デモ走行のチップ（デモ / 一時停止 / 1x・2x・5x）
   │  ├─ NavFloatingButtons.ts メディア操作バー + 現在地追従 + 音声ミュート + PiP の丸ボタン
   │  ├─ NavStatusCard.tsx     ナビ中の下部ステータスカード（四隅が丸いフローティング）
   │  ├─ MediaControlBar.tsx   メディア操作バー（前へ / 再生・一時停止 / 次へ）
   │  ├─ MenuSheet.tsx         メニューシート（4 項目 + 版本表示つき）
   │  ├─ SubScreen.tsx         お気に入り/履歴/オフラインマップ/設定の共通シェル
   │  ├─ SpeedMeter.tsx        自転車用スピードメーター（コンパクト表示 + サイクルコンピュータ）
   │  ├─ RecordingBadge.tsx    記録中バッジ（赤いドット + 距離）と詳細モーダル
   │  ├─ RideTrackMap.tsx      走行の軌跡だけを描く小さな地図
   │  ├─ MicButton.tsx         音声検索を始めるマイクボタン
   │  ├─ VoiceSearchModal.tsx  音声認識のモーダル（波紋 + リアルタイム文字）
   │  └─ maneuverIcons.ts      maneuver → Ionicons アイコン対応表
   ├─ hooks/
   │  ├─ useAppTheme.ts        設定 + useColorScheme() から配色・テーマ名を返す
   │  ├─ useNow.ts             営業時間の判定用に現在時刻を定期取得するフック
   │  ├─ useLocationWatcher.ts 権限要求・位置/方位の watch
   │  ├─ usePlaceSearch.ts      デバウンス付き住所・施設名検索（6 秒タイムアウト）
   │  ├─ useRoutePlanner.ts     3 手段を並列取得・画面を戻したら通信を abort
   │  ├─ useActiveRoute.ts      移動手段ごとのルート案と選択中ルートの取得
   │  ├─ useNavProgress.ts      現在地→ポリライン射影で進捗・次操作を算出
   │  ├─ useSnappedPosition.ts  現在の位置をルートへ吸着させる (35m 以内)
   │  ├─ useNavVoice.ts         走行中の音声案内の発話トリガー
   │  ├─ useKeepScreenAwake.ts  ナビ中の画面スリープ防止 (expo-keep-awake)
   │  ├─ useCycleComputer.ts    自転車の速度・距離・走行時間・標高の計測
   │  ├─ useAutoReroute.ts      ルート逸脱 (35m) を検知して自動で再経路探索
   │  ├─ useEffectivePosition.ts デモ中なら疑似位置、それ以外は実測位置を返す
   │  ├─ usePictureInPicture.ts PiP 対応可否と「いま小窓か」の判定
   │  ├─ useDemoDriver.ts      デモ走行の疑似現在地を滑らかに動かす (約 30fps)
   │  ├─ useRideRecording.ts   自動走行レコーディングを画面へ接続するフック
   │  └─ useScreenBrightness.ts ナビ中の画面輝度とバッテリー低下時の省電力モード
   ├─ screens/
   │  ├─ MapScreen.tsx        モードごとのオーバーレイ合成 + BackHandler
   │  ├─ FavoritesScreen.tsx  お気に入り画面（自宅 / 職場 / お気に入り）
   │  ├─ HistoryScreen.tsx    履歴画面（最新20件）
   │  ├─ OfflineMapScreen.tsx オフラインマップ画面（ダウンロード / 一覧 / 削除）
   │  ├─ SettingsScreen.tsx   設定画面（配色・手段・速度・音声・画面・走行記録）
   │  └─ RideLogScreen.tsx    走行記録（ライドログ）の一覧 + 詳細
   ├─ services/
   │  ├─ geocoding.ts          ジャンル/店名検索の分岐・Foursquare / Photon / Nominatim マージ
   │  ├─ foursquare.ts         Foursquare Places API クライアント（失敗時は null を返してフォールバック）
   │  ├─ foursquareGenres.ts   ジャンル → 英語クエリ + Foursquare カテゴリ ID の対応表
   │  ├─ placeLookup.ts        地図の長押し → 場所の特定（Foursquare → Overpass → 逆ジオコーディング）
   │  ├─ overpass.ts           Overpass 検索（ジャンル語 / 名前一致）+ GenreRule 定義
   │  ├─ addresses.ts          逆ジオコーディング（住所の逐次補完）
   │  ├─ placeSynonyms.ts      日本の略称 → 正式名称の変換表
   │  ├─ mapStyle.ts           ライト/ダークの地図スタイル取得 + 日本語ラベル調整
   │  ├─ offlineMap.ts         MapLibre OfflineManager 連携（範囲計算・進捗・削除）
   │  ├─ http.ts               タイムアウト付き fetch / 再試行 / レート制限
   │  ├─ routing.ts            ORS 優先の経路取得 + OSRM フォールバック
   │  ├─ openrouteservice.ts   OpenRouteService クライアント (ORS の案内 → 既存ステップ形式)
   │  ├─ voice.ts              音声の連続再生 (expo-audio) + キュー制御 + ナビ終了で停止
   │  ├─ voiceGuide.ts         maneuver → 音声キーの変換 (純粋関数)
   │  ├─ mediaControl.ts       外部メディアアプリ (Spotify 等) の再生操作
   │  ├─ pictureInPicture.ts   PiP (ピクチャーインピクチャー) への移行
   │  ├─ rideRecording.ts      走行記録の実行 (監視の開始/停止・通知・権限)
   │  ├─ rideBackgroundTask.ts TaskManager のバックグラウンド位置情報タスク定義
   │  ├─ rideStorage.ts        走行記録の保存 (index.json / ride-*.json / active*.jsonl)
   │  ├─ rideExport.ts         GPX (.gpx) の書き出しと expo-sharing での共有
   │  ├─ voiceSearch.ts        音声認識 (expo-speech-recognition) の実行とイベント通知
   │  ├─ brightness.ts         画面輝度の取得 / 設定 / 元に戻す処理
   │  └─ storage.ts            AsyncStorage (地点 / 履歴 / 設定 + 旧形式からの移行)
   ├─ store/
   │  ├─ useAppStore.ts        アプリ状態 (Zustand)
   │  ├─ useLocationStore.ts   位置情報状態 (Zustand・更新頻度が高いため分離)
   │  ├─ usePlacesStore.ts     保存済み地点 (自宅/職場/お気に入り) + 目的地履歴
   │  ├─ useCycleStore.ts      自転車用スピードメーターの計測値 (Zustand)
   │  ├─ useToastStore.ts      トーストの表示メッセージ (Zustand)
   │  ├─ useSettingsStore.ts   アプリ設定 (配色・既定手段・デモ速度・音声・画面)
   │  ├─ useVoiceStore.ts      音声検索の状態 (Zustand)
   │  └─ useRideStore.ts       走行記録の進捗と保存済み一覧 (Zustand)
   └─ utils/
      ├─ geo.ts                haversine / ポリライン射影 / 境界計算 / 任意比率の点
      ├─ navigation.ts         ナビ進行状況の計算 (純粋関数・単体テスト可能)
      ├─ routeSnap.ts          現在地をルートへ吸着させる処理 (純粋関数)
      ├─ smoothPosition.ts     60fps の位置・方位補間 (requestAnimationFrame)
      ├─ rideRecorder.ts       走行記録の状態機械 (開始/停止判定・距離・標高) (純粋関数)
      ├─ gpx.ts                GPX 1.1 の書き出し (純粋関数)
      ├─ brightness.ts         画面輝度の判定 (ナビ用・省電力用) (純粋関数)
      ├─ openingHours.ts       OSM の opening_hours 解析と営業状態の判定 (純粋関数)
      ├─ placeCategories.ts    OSM の施設種別 → 日本語カテゴリ名 (正式名 / 短い名)
      ├─ places.ts             保存済み地点 ⇄ 検索結果の変換
      ├─ routes.ts             ルート案の展開と通り名の要約
      ├─ routeInstructions.ts  maneuver → 日本語の指示文 (純粋関数)
      └─ format.ts             距離・時間・時刻・日付・バイト数の日本語フォーマット
```

`src/app/` 配下にルーティング用のスクリーンを置かず、単一画面構成の意図から
`src/screens/MapScreen.tsx` を 1 枚だけ置いています（AGENTS.md の Expo Router 規則からの
意図的な逸脱。画面遷移は Zustand の `mode` 遷移で完結するため、ルーターは導入していません）。

---

## 3. セットアップ

### 3.1 必要なもの

- **Node.js 20 以降** / npm
- **Android SDK** (API 37 ビルド用) と **JDK 17 または 21**
  - Android Studio の「SDK Manager」で *Android SDK Platform 37* と *Build-Tools 37.0.0* を導入
  - コマンドラインから入れる場合、`sdkmanager` のパッケージ名は
    `platforms;android-37.0` / `build-tools;37.0.0` / `platform-tools` になる
    （API 37 は `37.0` / `37.1` / `37.2` の小数バージョン単位でしか公開されていない）
  - **NDK 27.1.12297006** も必要（React Native 0.88.1 の `libs.versions.toml` が指定する版）
  - `ANDROID_HOME` / `ANDROID_SDK_ROOT` を設定
  - `java -version` と `adb version` が通ること
- **実機**: Redmi 12 5G（USB デバッグ ON）

> MapLibre はネイティブモジュールを含むため **Expo Go では動きません**。後述の
> Development Build が必須です。

### 3.2 依存関係のインストール

```bash
npm install
```

### 3.3 API キーの設定（`.env`）

経路探索（ORS）と店舗検索（Foursquare）は API キーを持ちます。
キーはリポジトリに **含めず**、ローカンの `.env` に置きます（`.env` は `.gitignore` 済み）。

```bash
# .env
EXPO_PUBLIC_ORS_API_KEY=xxxxxxxx
EXPO_PUBLIC_FOURSQUARE_API_KEY=xxxxxxxx
```

- `EXPO_PUBLIC_` で始まる変数は **Metro が JS にインライン化**します。
  そのため **ネイティブコードのビルドは不要**で、`.env` を書き換えたあとは
  dev サーバーを再起動するだけです
- **キーが無くてもアプリは動きます。** ORS は OSRM へ、
  Foursquare は Overpass / Photon / 国土地理院へ自動でフォールバックします
- キーを設定しない場合、ORS への通信は **行われません**（キー未設定の時点で
  即座にフォールバックします）

### 3.4 ネイティブ設定の生成（prebuild）

```bash
npm run prebuild:android          # = npx expo prebuild --platform android
```

`android/` は生成物のため `.gitignore` 済みです。手で編集せず、`app.json` と
config plugin で管理してください。設定変更後に再生成するには:

```bash
npm run clean:android             # = npx expo prebuild --platform android --clean
```

生成される `android/gradle.properties` には以下が入ります（要確認）:

```properties
newArchEnabled=true
hermesEnabled=true
org.maplibre.reactnative.locationEngine=default
android.minSdkVersion=24
android.compileSdkVersion=37
android.targetSdkVersion=37
android.buildToolsVersion=37.0.0
```

`locationEngine=default` は **Google Play Services を不要にする**設定です。F-Droid 版など
Play Services が入っていない端末でも位置取得が動きます。

#### `compileSdkVersion` は 37 必須（重要）

`expo-location` 58.0.24 の AAR は `minCompileSdk=37` を要求します。
`compileSdkVersion` が 36 のままだと EAS Build が次のエラーで失敗します:

```
Dependency 'host.exp.exponent:expo.modules.location:58.0.24' requires libraries and
applications that depend on it to compile against version 37 or later of the Android APIs.
:app is currently compiled against android-36.
```

これは `expo-build-properties` で `compileSdkVersion` を **36 に固定していたため**に起こりました。
Expo SDK 58 の既定値は React Native 0.88.1 のバージョンカタログ
(`node_modules/react-native/gradle/libs.versions.toml`) に由来し、
`compileSdk = "37"` / `buildTools = "37.0.0"` / `targetSdk = "36"` です。
`app.json` では `compileSdkVersion: 37` / `buildToolsVersion: "37.0.0"` を明示し、
要件に従い `targetSdkVersion: 37` にしてあります（Expo の既定値 36 に従う場合は
この 1 行を削除しても構いません）。

> ローカルで Gradle ビルドする場合は **Android SDK Platform 37** と
> **Build-Tools 37.0.0** がインストールされている必要があります。
> EAS Build の SDK 58 対応ビルドイメージには既に導入されています。

---

## 4. 実機でのビルド・動作確認

### 4.1 方法 A: ローカルで Gradle ビルドしてインストール

```bash
npx expo run:android              # ビルド → インストール → Metro 起動
```

※ USB 接続した実機から端末を選ぶには `--device` が必要です。

```bash
npx expo run:android --device
```

Metro を起動したら、実機のアプリ左上に出現する開発メニューから
**「Development builds → Create development build」** ではなく、通常の Metro 接続
（`a` キー / アプリ起動時の接続確認）を選んでください。開発ビルドは Metro に
接続されるまで起動時に白い画面のままになります。

#### APK だけをローカルで作る

端末へインストールせずに APK だけ手元に置きたい場合は Gradle を直接叩きます。

```bash
npm run clean:android             # app.json を反映して android/ を再生成
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

`assembleDebug` は JS バンドルを埋め込まないため、起動には Metro が必要です。

> メモリが 8 GB 未満のマシンでは Gradle daemon が OOM で落ちることがあります。
> その場合は `./gradlew assembleDebug --no-daemon --max-workers=2 -Dorg.gradle.jvmargs="-Xmx2560m"`
> のようにワーカー数とヒープ量を調整してください。

### 4.2 方法 B: EAS でビルド（ローカルに JDK / SDK が無い場合）

```bash
npx eas-cli@latest build --profile development --platform android
```

ビルドが完了したら **Development build の QR コード** を表示し、実機で読み取って
インストールします。その後 `npx expo start` で Metro を起動してください。

### 4.3 動作確認手順

1. アプリを起動 → 位置情報の許可ダイアログで **「許可」**
2. 現在地を取得してから地図が描画され、**地図は最初から現在地を中心に開きます**
   （位置情報を取得できない場合のみ東京駅をフォールバックに使います）
3. 画面下部の検索バーをタップ → 「検索シート」がせり上がる
4. 検索バーに `新宿駅` や `東京都渋谷区` などを入力 → debounce 450ms 後に結果一覧
   （結果は **現在地に近い順**。`ファミマ` のように略称で打っても正式名称に展開して検索する）
5. 検索バーに `コンビニ` `カフェ` `公園` のようなジャンル語を入力 →
   **Overpass で該当種別だけを取り出し、現在地に近い順に全件表示**（店名・距離・住所つき）。
   6 秒で必ず結果が出るかエラーになります（「検索中…」のまま固まりません）
6. 結果の行をタップ → **`place_detail`（目的地詳細画面）**へ遷移。
   地図は目的地のピンへ寄り、下部シートに施設名・カテゴリ・距離・3 手段の所要時間が出ます。
   右端の「経路」ボタン → `route_select`（ダークな上部バー + ルート線 + 下部シート）、
   「ナビ開始」ボタン → その場で `navigating` へ進みます
7. 検索シートの**フィルターチップ**（検索バーの直下）で絞り込めます。
   「営業中」を押すと現在営業中の施設だけ、「コンビニ」等を押すとそのカテゴリだけ残ります。
   「近い順」を押すと絞り込みが解除されます
8. 地図上の**赤いピン**（検索候補すべて）をタップしても、その場所の詳細画面へ進みます
9. 移動手段タブ（車 / 自転車 / 徒歩）を切り替えると、所要時間が表示されているルートに
   即座に切り替わります（再取得は不要）
10. ルート候補カード、または地図上の**所要時間バッジ**をタップするとルートが切り替わります
11. スカイブルーの「ナビ開始」→ `navigating`（ダークバナー + 追従カメラ + 下部ステータスカード）
12. Android の戻るボタンで `place_detail` → `searching`、`route_select` → `home` と段階的に戻る
13. 場所の詳細画面にある **☆ボタン**でお気に入りに登録・解除、または検索シートの
    「自宅」「職場」chip で現在地・地図中心・検索結果の 1 件目を登録
14. 目的地詳細画面で **住所のコピーアイコン**を押すと、クリップボードへ住所を
    コピーし、画面上部にトーストが出ます。電話番号があれば **「発信」** で電話アプリが開きます
15. 目的地詳細画面で **「+ 経由地に追加」** を押すと、ルート選択画面のタブの下に
    経由地が出る（× で取り除けます）。ルートはこの地点を順番に経由します
16. 検索バー右端の **メニュー** → 「お気に入り」「履歴」「オフラインマップ」「設定」
    の各画面へ。**オフラインマップ**では「現在地の周辺をダウンロード」を押し、
    進捗 (%) を見ながら保存完了を待ちます
17. 設定画面で配色を「ダーク」にすると、アプリ全体の配色と地図スタイルが切り替わります
    （再起動は不要。値は端末へ即保存されます）
18. 設定画面の「画面スリープ防止」を ON にしておくと、**ナビ中だけ画面が消灯しません**
    （ナビを終えると自動的に解除されます）
19. ナビを開始すると**カーナビ音声**が鳴ります
    （開始 → 手前の予告 → 交差点直前の指示 → 到着）。
    右のミュートボタン、または設定画面の「音声案内」で無音にできます
20. **目的地に着くと `arrived`（到着画面）**へ移り、走行距離・所要時間・移動手段が表示されます。
    「完了」でホームへ戻り、「☆ お気に入りに追加」で到着した場所をお気に入りへ登録できます
21. ナビ中の右側ボタン群の**上**にある**メディア操作バー**（⏮ / ⏯ / ⏭）で、
    再生中のアプリ（YouTube Music / Spotify など）を操作できます。
    設定画面の「メディアコントローラー表示」を OFF にすると消えます
    （ホーム画面では表示されません）
22. ナビ中の右側ボタン群の**PiP ボタン**を押すと、画面が小窓になります。
    小窓中は「地図 ＋ 次の曲がり角と距離」だけが残り、
    全画面へ戻すと通常の表示に自動復帰します
23. ルート検索のあいだに Android の戻るボタンで `home` へ戻っても、
    **遅れて青い線が出ません**（通信が中断されます）
24. ナビの「× 終了」やデモ走行の停止を押すと、
    **鳴っている音声が即座に止まり**、裏で鳴り続けません
25. 交差点の手前（8m 以内）でなく、**実際に交差点を通過したあと**に
    バナーと音声が次の案内へ切り替わることを確認します
    （交差点まで 20〜30m のままなのに切り替わらないこと）
26. 設定画面の「自動走行レコーディング」を ON にすると、位置情報・通知・
    バックグラウンド（「常に許可」）の許可を求められます
27. 自転車などで **時速 7km 以上を 15 秒以上**走ると、左下に赤いドット付きの
    **「● 記録中 2.4km」バッジ**が現れ、通知バーに「🚴 走行を記録中...」が出ます
    （徒歩では始まりません）
28. **時速 6km 未満（停止・徒歩）が 1 分 30 秒**経つか、バッジをタップして「記録を終了」すると保存されます。
    メニュー → 「🚴 走行記録（ライドログ）」から履歴・地図・GPX 共有を確認できます
29. ルート未設定のホーム画面では、**カメラが現在地を追従**したまま動き続けます。
    指で地図をパンすると追従が止まり、右下の「現在地へ移動」を押すと追従へ戻ります
30. ナビ中、**現在地アイコンが道路の上に乗る**ことを確認します
    （GPS の誤差で道路から少しずれて見える場合は、35m 以内なら自動で道路へ吸着します）

---

## 5. 使っている無料サービスと制約

| 用途 | サービス | 認証 | 主な制約 |
| --- | --- | --- | --- |
| 地図タイル / スタイル | [OpenFreeMap](https://openfreemap.org/) (`liberty` / `dark`) | 不要 | スタイル JSON はリモート取得し、**アプリ側で日本語ラベルに書き換えてから** `mapStyle` に渡します（下記「地図スタイルの日本語ラベル調整」参照）。スタイルは **OS の配色設定**に合わせて `liberty` / `dark` を使い分けます。オフライン利用は**メニュー「オフラインマップ」**から。現在地周辺 (約5km四方) のタイルを端末へ保存できます |
| 店舗検索・長押しピンの facility 特定 | [Foursquare Places API](https://docs.foursquare.com/places/docs-api) | **API キーが必要**（`EXPO_PUBLIC_FOURSQUARE_API_KEY`） | キーは `.env` に置き、**`EXPO_PUBLIC_` 接頭辞で JS にインライン化**するためネイティブコードのビルドは不要です。現行 API は `https://places-api.foursquare.com/places/search` + `Authorization: Bearer <key>` + `X-Places-Api-Version` ヘッダー（旧 `api.foursquare.com/v3/...` は 410 Gone で廃止済み）。**無料枠では月次の呼び出し上限**があり、超過時と認証エラー時は **例外を投げずに Overpass / Photon / 国土地理院へ静かにフォールバック**します。**`hours`（営業時間）は Premium 専用フィールド**で、Pro プランでは 429 になるため、`hours` だけ外した要求へ自動で切り替えます |
| ジャンル検索（種類別） | [Foursquare](https://docs.foursquare.com/places/docs-api)（第一候補） + [Overpass API](https://overpass-api.de/)（4 ミラー並列） | Foursquare のみキーが必要 | Foursquare の `query` は**英語のカテゴリ名**でしか効かないため、ジャンルごとに英訳語 (`src/services/foursquareGenres.ts`) を使い、返り値はカテゴリ ID で絞ります。Overpass は `overpass-api.de` / `overpass.kumi.systems` / `overpass.private.coffee` / `maps.mail.ru` を並列で叩き、最初に成功したインスタンスを採用します。混雑時は 502 / 504 / タイムアウトするため、**失敗時は Photon / Nominatim のカテゴリ検索へフォールバック**します |
| 店名・施設名検索 | [Foursquare](https://docs.foursquare.com/places/docs-api)（第一候補） + [Overpass API](https://overpass-api.de/) + [Photon](https://photon.komoot.io/)（並列） + [Nominatim](https://nominatim.openstreetmap.org/)（補助） | Foursquare のみキーが必要 | Foursquare の `radius` は検索円の大きさで、半径を大きくすると一番近い施設が除外されます。ジャンル検索では `radius` を指定せず、店名検索では 2500m を指定します。Nominatim は **1 req/sec**。検索は debounce 450ms。Photon は `lang=ja` 非対応（`ja` 指定で 400）のため指定しない。Photon の `lat`/`lon` は絞り込みではなく Location Bias なので、**半径内の結果があれば半径外は落とす**（`preferNearby`） |
| 逆ジオコーディング（住所） | [Nominatim reverse](https://nominatim.openstreetmap.org/reverse) → [国土地理院 AddressSearch](https://msearch.gsi.go.jp/address-search/AddressSearch) / [BigDataCloud](https://www.bigdatacloud.com/) | 不要 | 1 req/sec 制限のため最大 10 件・同時実行 3 件で逐次補完します。国土地理院は座標クエリで 0 件を返すことがあるため、名所や住所が見つからないときは Nominatim の結果を優先します |
| 経路探索（車・徒歩・自転車） | [OpenRouteService](https://openrouteservice.org/)（第一候補） + [OSRM 公開デモ](https://router.project-osrm.org/) / [routing.openstreetmap.de](https://routing.openstreetmap.de/)（フォールバック） | **ORS のみキーが必要**（`EXPO_PUBLIC_ORS_API_KEY`） | ORS は `https://api.heigit.org/openrouteservice/v2/directions/{profile}/geojson` へ POST します（旧 `api.openrouteservice.org` は 2026-11-24 で 410 Gone）。キーは `.env` に置き、**`EXPO_PUBLIC_` 接頭辞で JS にインライン化**するためネイティブコードのビルドは不要です。**キー未設定・429（日次上限）・401・通信エラー・経路なし**のときは **例外を投げずに OSRM へ静かにフォールバック**します。`**/geojson` なので車も徒歩も自転車も同じ形式で扱えます |
| 経路探索（車・フォールバック） | [OSRM 公開デモ](https://router.project-osrm.org/) | 不要 | デモサーバー。混雑時に遅延・429 が出ることがある |
| 経路探索（徒歩・フォールバック） | [routing.openstreetmap.de/routed-foot](https://routing.openstreetmap.de/) | 不要 | 公開デモサーバーは `foot` を指定しても車の距離を返すため、歩行専用グラフを持つ別インスタンスを使用 |
| 経路探索（自転車・フォールバック） | [routing.openstreetmap.de/routed-bike](https://routing.openstreetmap.de/) | 不要 | 自転車専用グラフを使うため自動車専用道路を自動的に回避します。URL 上の profile 名は `driving` のまま。所要時間は **平均 16km/h** で再計算します |
| 位置情報 | `expo-location` | 不要 | Android の位置情報権限が必要 |
| 走行記録（自動レコーディング） | `expo-task-manager` / `expo-notifications` / `expo-sharing` / `expo-file-system` | 不要 | **Expo Go では動きません**（バックグラウンドタスクとフォアグラウンドサービスは開発ビルドが必要）。Android 11 以降は位置情報の「常に許可」も必要 |
| 住所のコピー | `expo-clipboard` | 不要 | ネイティブモジュール。SDK 58 では Expo Go にも同梱されていますが、本アプリは開発ビルドを使用するため **1 回の再ビルドが必要**です |
| バージョン表示 | `expo-constants` | 不要 | `Constants.expoConfig?.version`（= app.json の `expo.version`）をメニュー下部に表示します |

補足:

- **公共 API の利用マナーを守ってください。** 本アプリは個人利用・低頻度を想定していますが、
  OSRM / Nominatim / Overpass の公開サーバーは SLA の保証がなく、ポリシー上「大量利用不可」
  とされています。長時間の連続利用は避けてください。
  - **Foursquare の無料枠**: 月次の呼び出し上限があります。429 を受けたときは
    そのまま **Overpass / Photon / 国土地理院へフォールバック**するので、
    検索が固まることはありません。
  - **ORS の無料枠**: 日次の呼び出し上限があります。429 を受けたときは
    そのまま **OSRM へフォールバック**するので、経路検索が失敗することはありません。
    目的地を選ぶたびに 3 手段ぶん（自転車・徒歩・車）を並列で要求するため、
    1 回の目的地選択で 3 件消費します。
  - **OSRM の代替ルート**は `alternatives=true` で取得します。サーバー側の実装差で
  0〜2 本程度が返る場合があり、返数が 0 のときはメインルートのみ描画します。
  - **Overpass への負荷**: ジャンル検索は半径 2.5km の全件取得になるため、
    リクエストは 1.5 秒間隔で直列化しています。クエリ自体のサーバー側タイムアウトは
    6 秒、クライアント側の打ち切りも 6 秒（`OVERPASS_TIMEOUT_MS` / `SEARCH_TIMEOUT_MS`）です。
  - **精度について**: 位置の精度はセル・基地局・Wi-Fi が混在するため数十m の誤差があります。
  ナビ中は `BestForNavigation` + `distanceInterval 3m` / `timeInterval 2s` で取得します。

---

## 6. 未実装（骨組みのみ）の項目

- **オフラインマップの自動更新**: ダウンロードしたパックは更新せず、
  同じ範囲を再ダウンロードすると上書きされます。
- **音声的速度の警告**（`speed_signal` / `speed_warning`）と
  **複合誘導**（`compound_*`）の音声ファイルは読み込み mappings には含めていますが、
  発話トリガーはまだ付けていません。
- **ナビ終了時の「`exit_now`」音声**も発話トリガーは付けていません。
  終了直後に裏で鳴り続けるのを避けるため、終了時は音声を即座に止める挙動にしています。

「お気に入り」「履歴」「オフラインマップ」「設定」「音声案内」「画面スリープ防止」
「音声検索」「画面輝度の自動調整」は実装済みです（下記 8 章参照）。

> **注意**: 音声案内 (`expo-audio`) と画面スリープ防止 (`expo-keep-awake`) は
> **ネイティブモジュールを含むため、1 回の再ビルドが必要**です
> （`expo export` だけでは動きません。Development Build / EAS Build を作り直してください）。
> 住所のコピー (`expo-clipboard`) もネイティブモジュールなので同様です。
> 音声検索 (`expo-speech-recognition`) と画面輝度 (`expo-brightness`) /
> バッテリー監視 (`expo-battery`) もネイティブモジュールなので同様です。
> 一方、お気に入り・履歴・設定の保存は `AsyncStorage` だけなので、
> 引き続き**再ビルドなしで現行 APK のまま動きます**。

---

## 7. 開発コマンド

```bash
npm start            # Metro 起動
npm run android      # expo run:android（ビルド + インストール）
npm run typecheck    # tsc --noEmit
npm run lint         # expo lint
npm run version:bump # app.json / package.json の patch を 1 増やす
npx expo-doctor      # 依存関係と設定の整合性チェック
npm run check:navigation # ナビのロジック (自動ステップ送り・到着判定) の単体テスト
npm run check:rides     # 走行記録の状態機械と GPX 書き出しの単体テスト
npm run check:brightness # 画面輝度 (ナビ用・省電力用) の単体テスト
npm run check:smooth    # 60fps の位置・方位補間の単体テスト
```

ナビのロジックは純粋関数に分離してあるので、Node から単体テストできます。

```bash
npm run check:navigation   # 自動ステップ送り・残り時間・到着判定・デモ走行のシミュレーション
npm run check:rides       # 走行記録の開始/停止判定・距離・標高・GPX のエスケープ
npm run check:brightness  # ナビ中の明るさ・バッテリー低下の判定・省電力モードの上限
npm run check:smooth      # requestAnimationFrame による 60fps 補間（途中更新で飛ばないこと）
```

### バージョン番号の運用

アプリのバージョンは `app.json` の `expo.version`（= `package.json` の `version`）で、
メニュー画面の下部に控えめに表示しています。

**修正・機能追加のたびに `npm run version:bump` を実行**してください。
patch 番号だけが 1 増えます（0.1.0 → 0.1.1 → 0.1.2 …）。
手でバージョン文字列を書き換えないでください（2 つのファイルがずれます）。

変更後に実機へ反映する流れ:

```bash
npm run prebuild:android    # app.json を変更した場合
npm run android             # JS のみの変更なら Metro 再起動だけで反映
```

---

## 8. 技術メモ

### 位置情報の取得フロー

室内でも現在地が確実に得られるよう、取得を **3 段構え** にしてあります
（`src/hooks/useLocationWatcher.ts`）。

| 段階 | API | 目的 |
| --- | --- | --- |
| 1 | `getLastKnownPositionAsync({ maxAge: 5分 })` | キャッシュされた位置を即座に表示する。年齢が 5 分超のものは破棄 |
| 2 | `getCurrentPositionAsync({ accuracy: Balanced })` | 1 回だけ確定させる。`Balanced` は基地局 / Wi-Fi 測位を使うため室内でも有効。**待ち上限 5 秒** |
| 3 | `watchPositionAsync({ accuracy: BestForNavigation, distanceInterval: 1, timeInterval: 1000 })` | 以降は継続監視で追従する。**1 秒ごと・1m ごと**で更新するため、速度表示とカメラ追従が遅れません |

補足:

- `expo-location` の `LocationOptions` に **timeout オプションは存在しない** ため、
  段階 2 の 5 秒上限は自前の `withTimeout()` で実装しています。タイムアウトしても
  監視 (`watchPositionAsync`) には移行するため、フローは止まりません。遅れて届いた
  測位結果も破棄せず反映します。
- `mayShowUserSettingsDialog: false` を指定しています。`true` のままだと、端末の
  ネットワーク測位が無効なときに Google の「位置情報を高精度にしてください」ダイアログが
  出され、閉じると要求自体が失敗してフローが止まってしまいます。
- 測位結果は `timestamp` で比較し、古いものが新しいものを上書きしないようにしています。
- 権限リクエストの結果・各段階の成否は `console.log('[Location] ...')` に出力します。
  画面上にもデバッグパネル（取得段階・取得元・精度・監視の有無・エラー）を表示します。

### MapLibre v11 の API

v11 は v10 と API が大きく異なるため、**記憶ではなく型定義を確認**して実装しています。

- ソース: `<GeoJSONSource id="..." data={geojson}>` — `data` は `@ReactProp` なので
  同じ `id` のままデータを差し替えれば地図上で更新される
- レイヤー: 統一された `<Layer type="line" source="..." paint={{...}} layout={{...}} />`
  （旧 `style` プロパティは v12 で削除予定）
- カメラ: `<Camera ref>` → `easeTo` / `jumpTo` / `fitBounds` / `zoomTo`
  （旧 `setCameraConfig` は廃止）
- `Marker` で出発地・目的地・現在地ピンを描画

### 地図スタイルの日本語ラベル調整

OpenFreeMap の `liberty` スタイルは `text-field` が
`concat(name:latin, "\n", name:nonlatin)` になっており、**`name:latin` を持たない
日本語の POI（セブンイレブン、ツルハドラッグなど）は concat が null となって
ラベルがまったく描画されません**。このため、既定のスタイルでは店舗名が見えません。

MapLibre v11 には実行時のスタイル変更 API がないため、`src/services/mapStyle.ts` で
スタイル JSON を取得して書き換え、**JSON 文字列**として `mapStyle` に渡しています
（ネイティブ側の `setReactMapStyle()` → `Style.Builder().fromJson()` が受け付ける形）。

書き換え内容:

- 名前の付いた symbol レイヤーすべて（POI・道路名・水面名・空港・地名）の
  `text-field` を `name:ja` → `name:nonlatin` → `name` → `name:latin` の順に
  探す `case` + `has` 式に差し替え（`["has", k]` でガードしないと
  `["!=", ["get", k], ""]` は欠損値に対して true になるため注意）
- POI レイヤー (`poi_r1` / `poi_r7` / `poi_r20`) の `minzoom` を 1 段ずつ下げ
  （15 / 16 / 17 → 14 / 15 / 16）、`text-size` をズーム補間にして
  `text-halo-color: #FFFFFF` / `text-halo-width: 1.8` を付ける
- ダークテーマでは文字色を `#CBD5E1`・縁取りを `#0F172A` にし、
  `text-transform: uppercase`（英字を大文字にする指定）を外します

取得に失敗した場合は元の URL にフォールバックするので、地図は表示できます。
（レイヤー調整の適用結果は `console.log('[MapStyle] ...')` に出力します）

### ライト⇄ダークの切り替え（OS の配色設定に完全追従）

UI パネル・カード・上部バー・下部シート・ステータスバーの色は
**React Native の `useColorScheme()`**（= OS の配色設定）で切り替えます。
`src/theme.ts` にライト用とダーク用のパレット（`AppPalette`）を定義し、
各コンポーネントは `useAppTheme()` で受け取るだけです（色を直接持ち込まない）。

| | ライト | ダーク |
| --- | --- | --- |
| ベース / カード | `#F8FAFC` / `#FFFFFF` | `#111827` / `#1E293B` |
| 文字 | `#0F172A` / `#1E293B` | `#F8FAFC` / `#CBD5E1` |
| アクセント | `#2563EB` | `#60A5FA` |
| 地図スタイル | `liberty` | `dark` |
| ルート線 | `#2563EB` | `#60A5FA` |

**地図スタイルもテーマに追従**させます。MapLibre v11 のネイティブ実装
（`MLRNMapView.setReactMapStyle()`）は、実行時にスタイルを切り替えると
**ソースだけを読み直してレイヤーを戻しません**
（`MLRNLayer.addToMap()` はマウント時だけ走るため）。実行時のスタイル差し替えでは
ルート線が消えてしまいます。

そこで **`<Map key={theme}>` で地図を作り直す**方式にしています。テーマが変わると
`key` が変わるため React 側で Map が再マウントされ、レイヤーも作り直されます。
スタイル JSON はテーマごとにキャッシュ (`loadTunedMapStyle(theme)`) するので、
再取得の通信コストはありません。

### カメラが東京駅へ飛べない理由と対策

以前はモード遷移のたびにカメラが **東京駅** に飛んでいました。原因は 2 つあります。

1. `<Map key={theme}>` の `theme` を「ルート選択・ナビ中だけダーク」としていたため、
   モードが変わるたびに **Map 自体が再マウント**され、`initialViewState` の
   東京駅へ戻っていた
2. `initialViewState.center` が東京駅の固定値だった

対策は次のとおりです。

- 地図のテーマは **OS の配色設定だけ**で決まるようにしました。
  モードが変わっても `key` は変わらず、地図は再マウントされません
- `initialViewState.center` は **現在地**を使います。
  地図は位置情報を取得できた時点で描画をはじめる
  （`canMountMap`）ため、最初から現在地が中心です。
  東京駅は位置情報を取得できない場合のフォールバックにのみ使います

### 所要時間バッジの重なり防止

ルート候補の「◯分」バッジは、`Marker`（RN のビュー）ではなく
**MapLibre の SymbolLayer**（`GeoJSONSource` + `Layer type="symbol"`）で描画します。

- バッジの位置は **ルートごとに違う割合**（`ROUTE_BADGE_RATIOS` = 50% / 35% / 65% / 42% / 58% / 28%）の
  点に置き、`coordinateAtRatio()`（距離ベース）で求めます
- `icon-allow-overlap: false` / `text-allow-overlap: false` を指定するため、
  **同じレイヤーのバッジ同士が重なって表示されることはありません**
  （重なった場合は一方が表示されなくなります）
- 選択中のバッジは **別レイヤーの一番上** に置きます。
  MapLibre の配置は上のレイヤーから行われ、上のレイヤーが衝突で優先されるため、
  選択中のバッジが別のバッジに押されて消えることはありません
- 文字は画像に焼き込まず、**地図側にグリフで描画**します。
  土台画像（ピル型）は `scripts/generate-badge-assets.mjs` が
  外部ライブラリなしで PNG を生成します（ライト/ダーク × 通常/選択中の 4 種）。
  `icon-text-fit: 'width'` で文字幅に合わせて伸縮します
- **バッジはルート線の上に浮かせます。**
  `text-anchor: 'bottom'` + `text-offset: [0, -1.2]` を指定し、
  文字の下端をルート線の上へ 1.2em（= 12px の文字サイズなら 14.4px）
  持ち上げます。ピル型の土台は文字を中心に作られます

> **注意**: MapLibre の RN バインディングは「配列の先頭が文字列なら式」と判定するため、
> `text-font` は `['Noto Sans Bold']` ではなく
> **`['literal', ['Noto Sans Bold']]`** と書く必要があります。

> **注意**: `icon-text-fit` を有効にすると、ネイティブは
> 「アイコンの箱を文字の箱から求める」ため `icon-anchor` は無視され、
> `icon-offset` に縦の値を与えると **文字が台地の外へ飛び出します**
> （maplibre-native `PositionedIcon::fitIconToText`）。
> そのため浮かせは `text-offset` で行い、`icon-offset` は `[0, 0]` のままにしています。

### 実走ロジック（自動ステップ送り・残り時間・到着判定）

ナビ中は位置更新のたびに `computeNavProgress()`（`src/utils/navigation.ts`）を呼んで
進行状況を計算し直します。React 側では `useNavProgress` がフックとして呼びます。

| 項目 | 判定方法 |
| --- | --- |
| 次に向かう交差点 | 走行中の区間が `currentStepIndex` のとき、**`steps[currentStepIndex + 1].maneuver.location`** への直線距離（最後の区間なら目的地） |
| 自動ステップ送り | **(a) 8m 以内まで近づいた**うえで **(b) 通過の証拠**があるときだけ次の区間へ送り、「その先」も同時に更新 |
| (b) の証拠 | ①距離が最小値から 2m 以上離れはじめた ②次の道路の進行方向へ方位が変わった ③（ルートへ吸着しているとき）ルート上の位置が交差点を通過した |
| 位置の飛び越し補正 | ③の経路。GPS の更新間隔で交差点を飛び越えても **後ろの交差点を指し続けません** |
| 残り距離 | `ルート全体の距離 − 進んだ距離`（ステップ距離の累積和なので「残りのステップ距離の合計」と等しい） |
| 残り時間 | **各ステップの「まだ走っていない部分」の合計**。ステップの開始/終了距離と現在位置を突き合わせ、通過済み・未開始・走行中の 3 パターンに分けて足し合わせる |
| 到着 | 目的地までの直線距離が **25m** 以下 → 「目的地周辺に到着しました」を表示してナビ完了状態になる |

- 現在地がルート上のどこにあるかは **ポリラインへの射影**（`projectOntoPolyline`）で求めます
- **`steps[i]` は「区間」を表します（OSRM / ORS 共通）。**
  `steps[i].maneuver.location` はその区間の **開始地点**（＝すでに通過した地点）で、
  次に向かう交差点は `steps[i + 1].maneuver.location` です。
  ここを測ると進むほど残り距離が増えてしまうため、必ず 1 つ先の交差点へ向かう距離を使います
- ORS のステップも同じ約束守です。ORS の応答には `location` は無く、
  **`way_points`（ポリライン配列の index ペア）** が入っています。
  `way_points[0]` がそのステップの誘導地点なので、
  `geometry.coordinates[way_points[0]]` を maneuver 位置として使います
- 以前は「前の距離が 15m 以内で、いまの距離が 2m 以上増えていたら」で判定していたため、
  **GPS が 15m → 24m と一跳びしただけで、まだ曲がっていないのに**
  先の案内へ切り替わっていました。
  現在は **(a) 接近済み**（一度 8m 以内まで近づいた）と
  **(b) 通過済み**（実際に通り過ぎた証拠）を**両方**満たしたときだけ送ります
  （`MANEUVER_CLOSE_M` / `MANEUVER_PASS_REGRESS_M` / `MANEUVER_TURN_DEGREES` /
  `MANEUVER_TURN_TOLERANCE_DEGREES` が `src/config.ts` にある）
- 「8m 以内まで近づいたか」を判定するには、**前回までの最小距離**が必要です。
  `useNavProgress` が `minDistanceRef` に最小距離を持ち、
  `computeNavProgress()` の第 7 引数（`NavProgressOptions`）として渡します
- デモ走行の高速倍率のときだけ「接近済み」の距離を広げます
  （`maneuverCloseRadiusM()` = 8m + 8m × (倍率 − 1)）
- GPS の更新間隔やデモの移動速度で交差点を通り過ぎたときは、
  ルート上の位置を見て次の交差点へ送るので、**後ろの交差点を指定し続けません**
- 案内バナーは `nextStepIndex`（次に向かう交差点）のアイコンと通り名を表示し、
  `afterStepIndex`（その先）を右のプレビューへ出します
- 区間 index は ref として保持し、**ルートが差し替わったら先頭から**やり直します
- 進捗の計算は純粋関数として分離しているので、`scripts/check-navigation.ts` で
  Node から単体テストできます

### 現在地の道路吸着（ルートスナップ）

生の GPS 座標をそのまま描くと、測位誤差によって自車アイコンが道路から
数十センチ〜数メートルずれて見えることがあります。ナビ中は座標を
**ルートポリラインへ吸着**させて描画します（`src/utils/routeSnap.ts` /
`src/hooks/useSnappedPosition.ts`）。

- 生の座標からポリライン上への**垂線の足**（最も近い点）を求めます
- 距離が **35m 以内**なら、その点と「その点での道路の向き」を表示に使います
  （アイコンが道路の上に乗るため、方位も道路の向きに一致します）
- **35m を超えた**場合は逸脱として扱い、生の GPS 座標を表示します
  （リルート判定もそのまま行えるようにするため）
- 吸着した座標は **ナビの残り距離・次の交差点までの距離の計算にも**使います。
  GPS の横方向の誤差がそのまま残り距離の誤差になるのを防ぐためです
- 逸脱判定（`OFF_ROUTE_THRESHOLD_M`）も **35m** で、吸着の上限と一致させています

### 60fps による位置・カメラの滑らかな補間

GPS の更新は 1 秒ごとなので、そのままだと自車マーカーとカメラが
1 秒おきにカクッと飛びます。`src/utils/smoothPosition.ts` で
**`requestAnimationFrame` によるリニア補間**を行います。

- 目標位置（生の座標、または吸着した座標）が更新されるたびに、
  **いま描いている位置 → 新しい目標位置** へ **950ms** かけて等速で補間します
  （`SMOOTH_POSITION_DURATION_MS`）
- 補間の途中で新しい目標が来ても、**開始時刻を取り直す**ので
  1 フレームで大きく飛ぶことがありません
- 目標が **1 秒より短い間隔**で更新される場合（デモ走行は 30fps）にも追従できます。
  補間の窓を作り直すたびに「いま描いている位置と新しい目標」を
  **動きの計画 (`MotionPlan`)** として作り直し、速度は
  「950ms で届く速さ」と「**目標が動いている速さ（推定）**」の大きい方を使います。
  止まった目標には 950ms でぴったり届き、動き続ける目標には取りこぼしません
- 目標の速さは `Date.now()` を使って推定します（上限 60m/s = 216km/h）。
  測位誤差による跳躍を「ものすごい速さで飛ぶ」とは解釈しないためです
- 計画を作り直すフレームでも、**直前の計画ぶんだけは先に進めます**。
  ここで 1 フレームを空けてしまうと、デモ走行 (30fps) では
  描画速度が半分のままになり、マーカーがデモ車から大きく遅れます
- 座標と **方位を同時に補間**します。方位は 0 度を挟んで逆回転しないよう
  角度として補間します
- 補間の状態はモジュールスコープに置くので、React の再レンダリングでは続きが途切れません
- マーカーは `useSyncExternalStore` で購読するため、**地図全体ではなくマーカーだけ**が
  60fps で再描画されます
- カメラは MapLibre 側の `easeTo({ duration: 950, easing: 'linear' })` で等速に動かします。
  MapLibre GL JS の `animationMode: 'linearTo'` / `animationDuration` は
  **React Native バインディングには無いため**、対応する `duration` / `easing` を使っています

### 現在地アイコンの見た目（通常時 / ルート案内中）

現在地マーカーは `src/components/CurrentLocationMarker.tsx` に集約し、
**ルート案内の有無で自動的に切り替わる** 2 パターンにしています。

| パターン | 使いどころ | 見た目 |
| --- | --- | --- |
| 通常時 | ルート案内していないとき（ホーム・検索・ルート選択） | 直径 42px の淡い半透明ブルー（`rgba(0,122,255,0.15)`）の外周 + 直径 26px の純白の丸（ドロップシャドウ付き） + iOS ブルー（`#007AFF`）のナビ矢印（`Ionicons` の `navigate`） |
| ルート案内中 | 実走行・デモ走行のナビ画面 | 直径 38px の **純白**の円形バッジ（柔らかいドロップシャドウ + 極細のグレー枠線）+ 鮮やかなブルー（`#0066FF`）の **左右対称な矢じり型シェブロン**（上頂点が鋭く、下辺中央が V 字に切れ込んだ形） |

#### 回転角の計算

- どちらも **画面上の進行方向** を向くように回転します。
  回転角は `bearing - mapHeading` です。
  - `bearing` … 端末のコンパス（通常時）またはルート線の向き（ナビ中）
  - `mapHeading` … 地図そのものの回転角（ヘディングアップのときは進行方向に一致）
- 地図が `mapHeading` だけ回転しているとき、矢印は **`bearing - mapHeading`**
  だけ回す必要があります。地図の回転ぶんを差し引かないと、
  地図の回転と二重に回って実際の進行方向とずれてしまいます。
- 通常時の `Ionicons` の `navigate` は **初期状態で右上 (45 度)** を向いています。
  そのためベース回転角に **`-45deg` の補正**を加え、
  `heading = 0`（北向き）のときには矢印の先端が真上を向くようにしています。
- ナビ中の矢じりは **`markerRotation = routeBearing - mapCameraHeading`** で計算します。
  ヘディングアップで地図が進行方向へ回転しているときは、
  地図側の回転を打ち消して、矢じりが画面上で常にルート線の先（真上）を
  向くようにするためです。

#### 地図の回転角の取得

- 地図の回転角は `MapCanvas` が `onRegionIsChanging` イベントから取得し、
  `mapHeading` として保持します（`MapRef.getBearing()` 相当の `bearing`）。
- `onRegionDidChange` ではなく **`onRegionIsChanging`** を使うのは、
  `did` はアニメーションが終わった後にしか呼ばれないため、
  ヘディングアップの回転中はマーカーが一周前の地図の向きを
  向き続けてしまうからです。`is` なら回転の途中でも通知されます。
- 1 度未満の変化は無視して、無駄な再描画を避けています。
- テーマを切り替えて地図を作り直すときは、回転角も 0（north-up）へ戻します。

#### シェブロンの描き方

- シェブロンの「矢じり型」は、CSS の `border` だけで作る三角形を
  3 枚重ねて実現しています（白い大きな三角形 = フチ → 青い三角形 = 本体 →
  白い三角形 = 下辺の切れ込み）。
- 3 枚とも **中心軸を完全に一致**させてあります
  （`NAVIGATING_ARROW` の寸法から各 `borderLeftWidth` / `borderRightWidth` を
  計算）。これにより左右対称な一行になります。
- React Native 0.88 の `ViewStyle` には `clipPath` が無いため
  （`react-native-svg` はネイティブモジュールなので再ビルドが必要）、
  ポリゴンは border 三角形で描いています。
  ネイティブモジュールの追加・再ビルドは不要です。

- マーカーはルート線・ルート候補ピン・所要時間バッジより **必ず前面** に出します。
  - `<Map>` の **最後の子要素** として描画する
  - `zIndex` を明示する（`CURRENT_LOCATION_MARKER.zIndex` = 100）
  - `zIndex` は props ではなく **`style` 経由** で渡します。
    MapLibre の `Marker` は v11.5.2 の時点で `zIndex` を props の型に宣言していません
    が、ネイティブ実装（iOS は `layer.zPosition`、Android は `translationZ`）は
    どちらも対応しています。React Native は `style` の中身(props と同じ有效期)を
    ネイティブ側のトップレベル props に平坦化するため、`style` 経由で届きます

### ルート未設定時のカメラ自動追従

ルート未設定の通常画面（ホーム・検索）では、**アプリの起動直後から**
カメラが現在地を追従します。

- `isCameraFollowing` の既定値は `true` です
- 位置更新のたびにカメラが現在地へ移動します
- **ユーザーが指で地図をパンしたときだけ**追従が解除されます
  （MapLibre の `onRegionWillChange` で `userInteraction` を判定）
- 右下の **「現在地へ移動」ボタン**で追従が再開されます
- 目的地詳細画面など、地図を別の場所へ移す画面では一時的に解除します

### ルート逸脱時の自動リルート

現在地からルートポリラインまでの最短距離が **35m** を超えたら「ルートから外れた」と
判断し、**現在地 → 目的地** のルートを移動手段ごとに取り直します
（`src/hooks/useAutoReroute.ts`）。

- 取り直し中は上部バナーに「リルート中...」を表示します
- 新しいルートは `setRoutePlan()` で差し替え、ルート線・ステップ・バッジがそのまま切り替わります
- 一度リルートしたら **10 秒間**は再取得しません（リルート直後は現在地と新しいルートが
  まだずれるため、そのまま判定すると連打してしまう）
- 取得に失敗した場合は古いルートをそのまま使い続けます
- 500m 以下の短いルートは GPS の誤差で誤判定されやすいため対象外にしています

### デモ走行モード（室内での検証用）

GPS が効かない室内でも、ルート上の疑似位置を動かしてナビの動きを確認できるように
しました（`src/hooks/useDemoDriver.ts`）。

- **開始方法**: ルート選択画面の「ナビ開始」を**長押し**する、またはナビ画面上部の
  「デモ」チップを押す
- **動き**: ルートのポリラインに沿って **約 30fps（33ms 間隔）で滑らかに**進みます。
  `requestAnimationFrame` のループで「経過時間 × 速度」だけ進み、
  ポリラインの頂点間は距離で線形補間するので、**コマ送りのガタつきが起きません**。
  進行方向（方位角）も自動で計算して地図を回転させます
- **操作**: ナビ画面上部のチップで **一時停止 / 再開** と **1x / 2x / 5x** の速度切替ができます
- **速度**: 1x (1倍) の基準速度は **移動手段ごとに現実的な値** です
  （`src/config.ts` の `DEMO_BASE_SPEED_KMH`）。

  | 移動手段 | 1x | 2x | 5x |
  | --- | --- | --- | --- |
  | 自転車 | 18km/h | 36km/h | 90km/h |
  | 徒歩 | 5km/h | 10km/h | 25km/h |
  | 車 | 40km/h | 80km/h | 200km/h |

  以前は「0.5 秒で 40m 進む」= 80m/s ≒ 288km/h という速さで動いていたため、
  スピードメーターには 200km/h 超と表示されていました。
  基準速度は設定画面の倍率をそのまま掛け合わせて使います
- **速度の値は 1 か所で管理**しています。
  `useDemoDriver` が計算した疑似速度 (m/s) を `useLocationStore.demoSpeedMps` へ入れ、
  スピードメーター (`useCycleComputer`) はその値をそのまま km/h へ換算して表示します。
  位置の変化から速度を推定し直さないので、**表示と実際の移動がずれません**
- **疑似位置の置き場所**: 疑似位置は実測の GPS 位置とは別のフィールド
  （`useLocationStore` の `demoPosition`）に持ちます。
  実測の GPS はデモ中も取りこぼさず、**ナビを終了すればそのまま実測の現在地へ戻ります**
- **終了時の戻り**: 「× 終了」や「ルート変更」でナビを終わると疑似位置を破棄し、
  地図の現在地マーカーとカメラを**実機の GPS 位置**へ即座に戻します
- 実走ロジックと同じ `computeNavProgress()` を通すので、**自動ステップ送り・残り距離の
  減少・到着判定**をそのまま確認できます
- **現在地マーカーには疑似位置と疑似方位をそのまま渡します**
  （`isDemoMode === true` のときは実機 GPS 座標を使わない）。
  カメラが追従する位置とマーカーが描く位置がずれると、
  マーカーが画面外に出て「現在地アイコンが見えない」ように見えるためです

### ルート候補の経由地名が「経路不明」にならないようにする
OSRM の `legs[0].summary` は、通り名を持たない道 (川沿いの道や細道) しかない
ルートでは空文字になります。空のままだと候補カードに「経路不明」と出て
どの道を通るのかが分からないため、`summarizeRoadNames()` で 3 段階にフォールバックします。

1. `legs[0].summary` があれば、その先頭の通り名を使う
   （OSRM の summary は `"青山通り, 宮益坂"` のような連結なので先頭だけを使う）
2. `summary` が空のときは `steps` の中から **最も距離の長い** 道路名を使う。
   最初に現れた微細な道ではなく、実際に長く走る道を表示する
3. どこにも通り名が無いときは、1 本目を「おすすめルート」、
   2 本目以降を「別ルート 1」「別ルート 2」…とする

ORS には `legs[0].summary` に相当するフィールドが無いため、
ORS の経路では常に 2 → 3 の経路で通り名を作ります。
ORS の `steps[].name` は「名前無し」のとき `'-'` を返すので、
その値は通り名として扱いません。

### ナビ中の手動スクロールで現在地へ戻らないようにする

ナビ中に地図を手でスクロールすると、位置更新のたびにカメラが現在地へ戻り続けて
扱いにくい挙動になります。そこで **カメラ追従フラグ**（`isCameraFollowing`）を
`useAppStore` に持ちます。

- ユーザーが地図をスクロールすると `false` になり、ナビ中の自動追従が止まります
- 解除するのは右側の **現在地ボタン** だけです（押すと `true` に戻して `easeTo`）
- 追従が切れている間はボタンのアイコンが淡い色になり、状態が一目で分かります
- **ルート未設定の通常画面（ホーム・検索）では起動直後から追従が有効です。**
  そのため、指で地図をパンしたときだけ一時的に解除されます
  （目的地詳細画面など、地図を別の場所へ移す画面だけ一時的に解除します）

**ユーザー操作の判定はタイミングの推測でなくて済みます。**
MapLibre v11 のネイティブ側はカメラ移動の理由 (`reason`) を持ち、
`userInteraction` / `animated` の 2 つのフラグとして返します。

| reason | userInteraction | animated | 発生源 |
| --- | --- | --- | --- |
| `USER_GESTURE` (1) | true | **false** | ユーザーのドラッグ / ピンチ |
| `DEVELOPER_ANIMATION` (2) | true | true | 自分の `easeTo` / `fitBounds` |
| `SDK_ANIMATION` (3) | false | true | SDK 側のアニメーション |

したがって **`userInteraction === true && animated === false`** なら
確実にユーザー操作と判定できます（`onRegionWillChange` で検出）。

### 移動手段ごとのルート案と選択

ルート選択画面のタブには **3 手段すべての所要時間**を出すため、
`useRoutePlanner` は `Promise.allSettled` で 3 本のルートを**並列に**取得します
（`fetchRoute` のプロファイル別 URL に 3 回アクセス）。1 つが失敗しても
他のは生きたまま使えます。

- 取得的ルート案は `routePlans`（移動手段 → `RoutePlan`）に格納します
- 選択中のルートは `selectedRouteIndexes`（移動手段 → index）に持ちます
- 到着予定時刻 (`routeEtas`) は**ストアのアクション内**でまとめて計算します
  （React 19 の `react-hooks/purity` ルールのため、render 中に `Date.now()` を
  呼べません）
- 地図の線・バッジ・ナビの進行状況は、すべて `useActiveRoute` が返す
  **選択中のルート**を参照します。地図のバッジをタップすると `selectRoute(index)` で
  切り替わり、`useNavProgress` も同じルートを追いかけます

### OpenRouteService (ORS) 統合

経路探索の第一候補は **OpenRouteService (ORS)** です（`src/services/openrouteservice.ts`）。
既存の OSRM 実装は **フォールバック** として残してあります。

#### エンドポイント

| 移動手段 | プロファイル | URL |
| --- | --- | --- |
| 自転車 | `cycling-regular` | `https://api.heigit.org/openrouteservice/v2/directions/cycling-regular/geojson` |
| 徒歩 | `foot-walking` | `https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson` |
| 車 | `driving-car` | `https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson` |

- **ホストが `api.heigit.org` である点に注意してください。**
  旧ホスト `api.openrouteservice.org` は 2026-04-28 に deprecated 扱いとなり、
  **2026-11-24 から HTTP 410 Gone** を返します（HTML の案内ページに
  移行先ホストが書いてあります）
- パスの先頭は **`/openrouteservice/v2/...`** です。
  `/v2/...` だと 404 になります
- **`/geojson`** を使うので、車・徒歩・自転車で同じ形式を処理できます

#### リクエスト

```http
POST https://api.heigit.org/openrouteservice/v2/directions/{profile}/geojson
Authorization: ${EXPO_PUBLIC_ORS_API_KEY}
Content-Type: application/json; charset=utf-8
Accept: application/json, application/geo+json
```

```json
{
  "coordinates": [[139.7671, 35.6812], [139.7703, 35.6854], [139.7632, 35.6871]],
  "language": "ja",
  "instructions": true
}
```

- **座標の順序は `[経度, 緯度]`** です（OSRM と同じ）。API の仕様どおり
  `[出発, 経由地…, 到着]` の順に並べます
- **認証は `Authorization: <key>` のヘッダーだけで、`Bearer` は付けません**
- キーは `process.env.EXPO_PUBLIC_ORS_API_KEY` から読みます。
  `EXPO_PUBLIC_` 接頭辞の変数は Metro が JS にインライン化するため、
  ネイティブコードのビルドは不要です

#### 代替ルート（alternatives）

ORS は代替ルートを **`features[]` の複数 feature** として返します
（OSRM の `routes[]` と同じ考え方です）。

- リクエスト body の **トップレベル** に
  `alternative_routes: { target_count: 2, weight_factor: 1.4 }` を足します
- **`options.alternative_routes` に入れると HTTP 400（Unknown parameter）になります。**
  入れ子は禁止で、必ずトップレベルです
- `target_count` の上限は **3** です。それ以上だと 400 になります
- サーバー側がパラメータを拒否した場合（400 で `alternative_routes` を含む）、
  **代替ルート無しで 1 度だけ再送**して経路を確保します

#### 応答 → 既存のステップ形式への変換

| 取りたい値 | ORS の場所 |
| --- | --- |
| ポリライン | `features[0].geometry.coordinates`（LineString / `[lon, lat]`） |
| 距離 | `features[0].properties.summary.distance`（メートル） |
| ステップ | `features[0].properties.segments[].steps[]` |
| 誘導の種類 | `steps[].type`（数値） |
| 通り名 | `steps[].name`（名前無しは `'-'`） |
| 日本語指示 | `steps[].instruction`（`language: 'ja'` で日本語） |
| 環状交差点の出口番号 | `steps[].exit_number` |
| 誘導地点の座標 | `steps[].way_points[0]`（**ポリライン配列の index**） |

**`steps[].location` というフィールドは存在しません。**
実際の応答にあるのは `way_points` で、これは
`geometry.coordinates` の **index ペア**（`[start, end]`）です。
誘導地点は `geometry.coordinates[way_points[0]]` にあります。

ORS の `steps[].distance` は **その誘導のあとに走る区間の長さ**で、
OSRM とまったく同じ意味です（`sum(step.distance) == summary.distance` が成立）。
そのため **インデックスのずらし処理は不要** で、そのまま既存の
`computeNavProgress()` に渡せます。

#### `type` → maneuver 対応表

ORS の `steps[].type` は数値で種別を表します。既存の `RouteStep` は
OSRM 風の `maneuverType` / `maneuverModifier` を持つので、
`src/services/openrouteservice.ts` の `ORS_MANEUVER_TYPES` で変換します。

| type | 意味 | maneuverType | maneuverModifier |
| --- | --- | --- | --- |
| 0 | 左折 | `turn` | `left` |
| 1 | 右折 | `turn` | `right` |
| 2 | 鋭角左折 | `turn` | `sharp left` |
| 3 | 鋭角右折 | `turn` | `sharp right` |
| 4 | 緩やかな左折 | `turn` | `slight left` |
| 5 | 緩やかな右折 | `turn` | `slight right` |
| 6 | 直進 | `continue` | — |
| 7 | ロータリー（出口番号は `exit_number`） | `roundabout` | — |
| 8 | ロータリーから出る | `roundabout turn` | — |
| 9 | U ターン | `u-turn` | — |
| 10 | 目的地に到着 | `arrive` | — |
| 11 | 出発 | `depart` | — |
| 12 | 分かれ道（左） | `fork` | `left` |
| 13 | 分かれ道（右） | `fork` | `right` |

- 変換後の maneuver は `src/services/voiceGuide.ts`（Panasonic 日本語 38 音声）と
  `src/components/maneuverIcons.ts`（Ionicons）にそのまま渡せます
- 日本語の `instruction` が返っているときはそれを優先し、
  無いときだけ `src/utils/routeInstructions.ts` の `buildJapaneseInstruction()`
  で組み立てます（OSRM 経路と文面を揃えるため）
- **ロータリーは `type: 7` に `exit_number` が直接付きます。**
  `type: 8` のステップが別途挿入されるわけではありません
- 最終 segment 以外の `type: 10`（経由地への到着）は読み飛ばします

### 検索の現在地バイアスと略称展開

- Photon には現在地 (`lat` / `lon`) を **Location Bias** として渡します。
  絞り込みではなく順位付けの重み付けなので、遠方の同名店舗が完全に消えるわけではありません。
  そのため、結果を **現在地からの直線距離の昇順**に並べ直しています
  （`sortByDistance` / `src/utils/geo.ts`）。
- 日本語の略称は正式名称へ展開してから併行検索します（`src/services/placeSynonyms.ts`）。
  例: `ファミマ` → `ファミリーマート`、`セブン` → `セブン-イレブン`、
  `スタバ` → `スターバックス`、`マック` → `マクドナルド`。
  `マクロ` や `胃薬` のような誤変換を防ぐため、`マク` `モス` `薬` などは
  語全体一致を要求する `strict` ルールにしています。
- 現在地が動いたときは検索し直さず、並び順だけ更新します
  （`useLocationStore.subscribe` を使うことで画面全体の再描画も避けられます）。

### ジャンル検索（Foursquare → Overpass の二段構え）

「コンビニ」のようなジャンル語は、**施設名としては OSM に登録されていない**ため
Photon / Nominatim の文字列検索では近所の店舗が一件もヒットしません
（最悪の場合「コンビニエンスストア」みたいな名前の施設が 50km 外からヒットします）。

そこでジャンル語は、まず **Foursquare Places API** でカテゴリ検索し
（`query` は英語のカテゴリ名。結果は `fsq_category_id` で絞り込む）、
取得できない・該当なしの場合に **Overpass API のタグ検索**へフォールバックします
（`src/services/overpass.ts` の `GENRE_RULES` / `matchGenre`）。

| 検索語 | Overpass タグ | 例 |
| --- | --- | --- |
| コンビニ | `["shop"="convenience"]` | コンビニ / コンビニエンスストア |
| スーパー | `["shop"="supermarket"]` | スーパー / スーパーマーケット |
| カフェ | `["amenity"="cafe"]` | カフェ / 喫茶店 |
| 駅 | `["railway"="station"]` | 駅 / 鉄道駅 |
| 公園 | `["leisure"="park"]` | 公園 / 緑地 |
| 病院 | `["amenity"="hospital"]` / `["amenity"="clinic"]` / `["amenity"="doctors"]` | 病院 / クリニック |
| トイレ | `["amenity"="toilets"]` | トイレ / 公衆トイレ |

- 検索半径はジャンル・店名とも **2.5km** に固定しています
  （`OVERPASS_GENRE_RADIUS_M` / `OVERPASS_NAME_RADIUS_M`）。
- 店舗名は `brand` + `name` + `branch` タグから「ブランド名 + 支店名」を合成します
  （例: `ファミリーマート 高知中央店`）。
- 距離でソートした上で、半径外の結果は落とします。

**Overpass の不安定さへの対処**が実用上の要です。

| 事象 | 対処 |
| --- | --- |
| 公開インスタンスが 502 / 504 / タイムアウト | 4 ミラーを **並列** で叩き、最初に JSON が返ったものを採用。遅れたクエリは `AbortController` で中断 |
| HTTP 200 でも XML エラー本文が返る | 本文が `{` で始まらない場合は失敗扱い（`不正な応答`） |
| 短時間で失敗した | 残り予算があれば 0.6 秒待って 1 度だけ再試行。**タイムアウトは再試行しない**（罐詰のインスタンスは混んでいるだけなので改善しない） |
| 全ミラーが失敗 | Photon / Nominatim のカテゴリ検索（`shop=convenience` + `bounded=1` + `viewbox`）へフォールバック。**最初から並走**させることで待ち時間を短縮しています |

> 実測では `overpass.kumi.systems` の DB が壊れていて常に XML エラーを返します。
> 仕様どおりミラーに含めていますが、実運用の冗長性は `overpass.private.coffee` と
> `maps.mail.ru` が担保しています。

**Nominatim のパラメータ制約**には注意が必要です。

- `amenity` は **構造化パラメータ**なので `q` と併用すると 400
  （`Structured query parameters ... cannot be used together with 'q' parameter`）。
- `shop` / `leisure` / `railway` / `tourism` は逆に **カテゴリパラメータ**なので `q` が必須。
- `healthcare` / `office` 単体では 400（`Nothing to search for`）。
- `bounded=1` + `viewbox=west,south,east,north` で検索範囲を絞れます。

### 自転車を既定の移動手段にする

- `useAppStore` の既定 `travelMode` は `cycling`、検索結果をタップした
  `selectDestination` でも **設定の「既定の移動手段」**（既定は自転車）に
  リセットしてからルートを引きます（`src/hooks/useRoutePlanner.ts`）。
  設定画面で「徒歩」「車」に変えておけば、目的地を選び直すたびにその手段が選ばれます。
- 自転車ルートは ORS の `cycling-regular` プロファイル（またはフォールバック先の
  自転車専用グラフ `routing.openstreetmap.de/routed-bike`）を使うため、
  **自動車専用道路を自動的に回避**します。
- どちらの API も `duration` はプロファイル固有の速度で算出されるため、**平均 16km/h**
  （`CYCLING_SPEED_KMH`）で **区間ごとに所要時間を再計算**します。ステップごとの
  表示時間も同じ基準で出し直します。
  これにより **車と自転車の所要時間ははっきり異なります**
  （実測で 自転車 16km/h / 車 約 40km/h）。
- **タブの切り替えではルートを取り直しません。** 3 手段ぶんを先に取得して
  `routePlans` に保持しているため、`setTravelMode` は即座に切り替わります。

### 検索結果の段階的表示

Overpass / Photon / Nominatim / 逆ジオコーディングは 1 つの応答に時間がかかります。
結果が出るまで待つと画面が「検索中…」のままなので、**途中結果を逐次描画**します。

- `onPartial`: Photon の結果 → マージ結果、の順に一覧へ反映
- `onAddress`: 住所が 1 件補完されるたびに、その 1 件だけを差し替え

これにより店名検索は 1.3〜2.7 秒で最初の結果が見え、住所は後から埋まっていきます。
リクエスト ID を照合して、古い応答が新しい応答を上書きしないようにしています。

### 「検索中…」が終わらない問題の修正

以前は応答の来ないサーバー（または混雑した Overpass）を待つ間に
**「検索中…」のまま固まっていました**。原因は待機の上限が存在しなかったことです。

現在は **3 重に打ち切ります**。

1. `usePlaceSearch` が検索ごとに `AbortController` を作り、**6 秒**で強制終了します
2. `overpass.ts` 側でも `OVERPASS_TIMEOUT_MS`（6 秒）を **deadline** として各ミラーの
   残り予算を配分し、予算を使い切ったら `AbortController` で中断します
3. `finally` ブロックで **必ず** `setSearchLoading(false)` を呼ぶため、
   成否・タイムアウト・中断のどの経路でもローディングは解除されます

さらに、結果が 1 件でも届いた時点で `onPartial` の中でローディングを解除します
（住所の補完はバックグラウンドで進むため、住所を待つ必要はありません）。
失敗時は「検索がタイムアウトしました。別のキーワードでお試しください。」と表示します。

### 検索・目的地詳細・到着の 3 画面刷新

デザインイメージ（`検索画面.jpg` / `目的地詳細画面.jpg` / `目的地到着画面.jpg`）に沿って、
検索 → 目的地詳細 → 到着 の 3 画面を作り直しました。ライト / ダークの両テーマに対応しています。

#### 検索画面

- **地図の候補ピンは「すべて」表示**します。以前は近い 6 件だけだったのを撤廃し、
  検索候補すべてを赤いピンで描画します。ピンをタップするとその場所の詳細画面へ進みます
  （`MapCanvas` の `CandidatePin` は `Marker` の `onPress` を使っています）。
- **検索バーの直下にフィルターチップ行**を置きます。
  - 「近い順」… 既定で選択済み（青）。タップで絞り込みをすべて解除します
  - 「営業中」… トグル。現在営業中の施設だけを残します
  - カテゴリチップ… 検索結果に含まれるカテゴリを件数順に数えて最大 4 件並べます
- **リスト行**は「左＝淡い青の丸 + ピンアイコン / 中央＝施設名・住所・営業状態 /
  右＝太字の距離 + ピル型の「経路」ボタン」に組み直しました。
  行本体 → `place_detail`、「経路」ボタン → `route_select` です。
- **営業状態**は OSM の `opening_hours` タグから判定します
  （`src/utils/openingHours.ts` の `evaluateOpeningHours`）。
  「営業中 • 24時間営業」を緑（`#16A34A`）、「まもなく閉店」（閉店まで 60 分以内）を橙で、
  「営業時間外」をグレーで表示します。`opening_hours` タグが無い施設は行を省略します。

> **営業時間は「今」の時刻に依存**するため、React の render 中で `Date.now()` を
> 呼ぶことはできません（React 19 の `react-hooks/purity` ルール）。
> `useNow()` フックが 1 分ごとに現在時刻を state へ入れてくれるので、
> 営業状態の判定はその値を使います。

#### 目的地詳細画面（`mode: 'place_detail'`）

- 開いた瞬間に `destination` を登録し、**3 手段のルートを並列で計算**します。
  こうすると所要時間ピルは估算ではなく実測の値を出せます。
  （地図にはルート線を出さず、目的地はピンのみ。ルート線は `route_select` 以降だけ描画します）
- 詳細行は **住所（コピー）/ 営業時間（展開）/ 電話番号（発信）/ 経由地追加** の 4 行です。
  コピーには `expo-clipboard`、発信には `Linking.openURL('tel:...')` を使います。
- **経由地**は `waypoints`（`SearchResult[]`）に持ち、`fetchRoute` が
  `出発地;経由地;…;目的地` の順に API へ渡します。
  - **OSRM** の応答は leg ごとに分かれるため、`normalizeRoute` で各 leg のステップを連結し、
    中間の leg の最後の `arrive` ステップ（経由地への到着）だけ読み飛ばしています
  - **ORS** の応答は `properties.segments[]`（leg 相当）が 1 つずつに分かれるため、
    各 segment の `steps[]` を連結し、**最終 segment 以外の `type: 10`（到着）だけ**
    読み飛ばしています。同じ扱いなので、どちらの経路でも
    到着点是「目的地 1 回」だけになります

#### 目的地到着画面（`mode: 'arrived'`）

- 到着判定は `useNavProgress` が行います。`**目的地 25m 以内**` になったら
  `arrivalSummary`（走行距離・所要時間・移動手段）を保存して `mode` を `arrived` に移します。
- ホームには戻らず、到着画面が専用シートを表示します。
  「完了」で `resetDestination()` してルート・ピン・状態をまとめて破棄してホームへ戻ります。
- 到着の音声（`finish`）が途切れないよう、`bindVoiceStopListener` は
  `arrived` へ移る場合は音声を止めません。

### 状態管理

Zustand を **6 つのストアに分割**しています。

- `useAppStore` … `mode` / 検索結果 / ルート / ナビ進捗 など UI 状態
- `useLocationStore` … 現在地・精度・方位など、2 秒〜4 秒ごとに更新される状態
  （デモ走行の疑似位置 `demoPosition` もここに置きます）
- `usePlacesStore` … 保存済みの地点（自宅 / 職場 / お気に入り）と目的地履歴
- `useSettingsStore` … アプリ設定（配色 / 既定の移動手段 / デモ速度 / 音声 / 画面）
- `useCycleStore` … 自転車用スピードメーターの計測値
- `useToastStore` … トーストの表示メッセージ（2.2 秒で自動的に消える）

分割することで、位置が更新されるたびにアプリ全体の UI が再レンダリングされるのを防いでいます。
また、保存データと設定は `useAppStore` から切り出しているので、**同じ情報を 2 箇所に持たない**
ようにできています。

現在地を使う画面は `useEffectivePosition()`（デモ中なら疑似位置、それ以外は実測位置を返す）
から取得します。実測の GPS 位置はデモ中も更新され続けるので、デモを解除すれば
地図の現在地マーカーとカメラはそのまま実測の現在地へ戻ります。

### お気に入り・履歴・設定の保存（再ビルドなしで動く理由）

保存はすべて **`@react-native-async-storage/async-storage`**（すでに導入済みの
ネイティブモジュール）に JSON で書き込んでいます。**新しいネイティブモジュールを
追加していないため、ビルドし直さなくてもいまの APK のまま動きます。**

| キー | 内容 |
| --- | --- |
| `personalnav.places.v1` | 保存済み地点（`{id, name, address, lat, lon, category}` の配列） |
| `personalnav.history.v2` | 目的地履歴（最新20件。同じ場所は先頭へ移動） |
| `personalnav.settings.v1` | アプリ設定 |

- 旧形式のキー（`personalnav.favorites.v1` / `personalnav.home.v1` /
  `personalnav.work.v1` / `personalnav.history.v1`）にデータがある場合、
  新しいキーが無いときに **自動で移行**します。
- 読み込んだ値は型チェックを通してから使います（壊れた JSON は読み飛ばします）。
- 地点データの形は仕様どおり `lat` / `lon`、検索側の `SearchResult` は
  `latitude` / `longitude` なので、`src/utils/places.ts` で相互変換します。

### 自宅・職場 chip の登録動作

検索シートの「自宅」「職場」chip は、**未登録なら登録**し、**登録済みなら 1 タップで
ルート選択画面へ進みます**。

- 未登録のとき: 現在の検索結果の 1 件目があればそれを登録。
  結果がなければ **地図の中心**を逆ジオコーディングして登録します
  （住所は Nominatim reverse → 国土地理院 AddressSearch / BigDataCloud reverse で取得）
- 登録済み: `selectDestination()` でそのままルート選択画面へ
- 「お気に入り」chip: 保存済みの一覧画面（`favorites`）を開きます

### オフラインマップ（MapLibre `OfflineManager`）

`src/services/offlineMap.ts` で MapLibre の `OfflineManager` を呼び出します。

- **範囲**: 現在地を中心にした正方形（既定で 5km 四方）。
  経度方向は `cos(緯度)` で補正して、縦横の距離感を揃えています
- **スタイル**: オフラインパックはスタイルを **JSON ではなく URL** で指定します
  （ネイティブ側の `OfflineRegionDefinition` が URL のみを受け付けるため）。
  画面では日本語ラベルの調整したスタイル JSON を使っていますが、
  **タイルの URL は同じ**なので、保存したタイルはそのまま地図で使えます
- **進捗**: `createPack()` の進捗リスナーで `%` を受け取り、プログレスバーに表示します
- **一覧**: `OfflineManager.getPacks()` から取得し、
  `pack.status()` の `state` / `completedTileCount` / `completedTileSize` を表示します
- **削除**: `OfflineManager.deletePack(id)` で個別に削除できます

### カーナビ音声案内（`expo-audio` + `assets/sounds/japanese_panasonic3/`）

ユーザーに用意された **38 個の `.ogg`** を `src/assets/voiceAssets.ts` で
`require()` して対応表（`VOICE_ASSETS`）にまとめ、`VoiceKey` 型で扱います。

- **Metro の既定の `assetExts` には `'ogg'` がありません。**
  そのため `metro.config.js` で `'ogg'` を追加しています
  （追加しないと `require('./x.ogg')` が解決できません）。
  型宣言は `types/assets.d.ts` の `declare module '*.ogg'` です
- 音声の連続再生は `src/services/voice.ts` の `playVoiceQueue(keys)` が担います。
  渡されたキーだけを **順番に** 再生し、1 個が終わるまで次へ進みません
- 再生モードは `setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' })`
  で設定します（サイレントモードでも鳴り、他のアプリはダッキングされます）
- `require()` した音声の置き場所は、ビルドの種類で自動的に切り替わります。
  **開発ビルド**では Metro の開発サーバーから取得し、
  **リリースビルド**では APK 内の `res/raw/`（`sounds_japanese_panasonic3_*` という
  Android のリソース名）に埋め込まれて読み込まれます。
  どちらのビルドでも `require()` の書き方は変えたままで動作します

発話トリガーは `src/hooks/useNavVoice.ts` が担います。

| タイミング | 条件 | 音声 |
| --- | --- | --- |
| ナビ開始 | `mode` が `navigating` になったとき | `start` |
| 手前の予告 | 次の交差点まで **150m〜200m** に入ったとき（各ステップ 1 回）。**ただし次の曲がり角までの区間が 120m 以上** のときだけ | `prepare_turn_right` / `prepare_turn_left` / `prepare_exit_right` / `prepare_exit_left` |
| 交差点直前 | 次の交差点まで **35m〜45m** に入ったとき（各ステップ 1 回） | `turn_right` / `turn_left` / `keep_right` / `keep_left` / `go_straight` / `u_turn` / `exit_right` / `exit_left` / `roundabout_1`〜`roundabout_6` |
| 連続カーブ | **その次の交差点まで 80m 以内** のとき | メイン音声の直後に `and_then_turn_right` / `and_then_turn_left` / `and_then_keep_right` / `and_then_keep_left` / `and_then_go_straight` / `and_then_exit_right` / `and_then_exit_left` |
| リルート | ルート逸脱で再経路探索が始まったとき | `recomputing` |
| 目的地到着 | 目的地 **25m 以内** に入ったとき | `finish` |

- 音声の選び方（`maneuver.type` / `maneuver.modifier` → キー）は
  `src/services/voiceGuide.ts` の **純粋関数** に分離しています。
  環状交差点は OSRM の `maneuver.exit`（ORS では `exit_number`）を使って
  `roundabout_1`〜`roundabout_6` を選びます
  （「入る」ステップに番号が無い場合は次の「出口」ステップの番号を見ます）
- 判定は `useAppStore.subscribe()` で状態変化時に行うため、
  **位置更新で画面が再レンダリングされることはありません**
- **デモ走行でも同じ判定**を使います（`useEffectivePosition()` と同じ位置情報なので、
  疑似位置でも同じタイミングで鳴ります）
- **ミュート中（設定 OFF またはナビ画面のミュートボタン ON）は再生しません。**
  ミュート中に鳴っている音声も `stopVoice()` 相当の処理で止まります

#### 音声の渋滞防止と割り込み（キュー制御）

`src/services/voice.ts` は「再生中の 1 フレーズ」＋「待機する最大 1 枠」しか
キューに積まない構成です。キューは「枠（グループ）」単位で管理し、
1 枠 = 「メインの指示」+「その先」 の 1 組を表します。

| 優先度 | 音声 | 扱い |
| --- | --- | --- |
| 3 | `finish`（到着） | 待機中の予告を捨てて最優先 |
| 2 | 直前案内 (`turn_*` / `keep_*` / `go_straight` / `u_turn` / `exit_*` / `roundabout_*`)、`recomputing` | 待機中の予告を捨てて割り込む |
| 1 | `and_then_*`（その先の連続案内）、`start` | 予告より優先 |
| 0 | `prepare_*`（手前の予告） | 最も優先度が低い |

- `prepare_*` が待機中のあいだに直前案内・到着・リルートが来たら、
  **古い予告を捨てて新しい緊急案内を先に鳴らします**
- 連続案内 (`and_then_*`) で伝えた次のステップでは、**予告 (`prepare_*`) を鳴らしません**
  （同じ交差点を二重に案内しないため）
- 短い区間（120m 未満）では予告を出さないので、短い道路を連続して走っても
  音声が詰まりません

#### ナビ終了時の停止

- ナビの「× 終了」「ルート変更」、Android の戻るボタンで `navigating` を抜けたとき、
  デモ走行を停止 / リセットしたときは、
  **再生中の `expo-audio` プレイヤーを即座に `pause()` して破棄し、
  待機中のキューを `[]` に空にします**（`stopVoice()`）
- 再生ループは **1 フレーズを鳴らし始める直前** に
  「まだ `mode === 'navigating'` か」を必ず確認します。
  ナビが終わっている場合は再生せずに中断します
- ナビ終了時の「`exit_now`」音声は鳴らしません
  （終了直後に裏で鳴り続けるのを避けるため。`exit_now.ogg` は未使用のまま残しています）

### 画面スリープ防止（`expo-keep-awake`）

- ナビ中 (`navigating`) かつ設定の「画面スリープ防止」が ON のあいだ
  `activateKeepAwakeAsync('personalnav-navigation')` で画面を消灯させません
- ナビを終えるとき・設定を OFF にするときは `deactivateKeepAwake()` で解除します
- `expo-keep-awake` は **config plugin を持たない** ため、`app.json` への追加設定は不要です
- `expo-audio` は config plugin を持ちます。録音を使わないので
  `microphonePermission: false` / `recordAudioAndroid: false` /
  `enableBackgroundRecording: false` を指定し、**マイクの権限を求めない**ようにしています
- `expo-audio` の **peer dependency である `expo-asset`** も直接インストールしています
  （`expo-doctor` が「ネイティブモジュールの peer は直接入れること」と警告するため）。
  `npx expo install expo-asset` で config plugin ごと追加されます

### 将来用ネイティブモジュールと権限

APK の再ビルドを 1 回にまとめるため、**まだ使っていないネイティブモジュールも
まとめて導入**しています（`npx expo install` で SDK 58 対応版を導入済み）。

| パッケージ | 用途 |
| --- | --- |
| `expo-task-manager` | バックグラウンド処理の土台（Android のヘッドレスタスク） |
| `expo-notifications` | ローカル通知 / 通知チャンネル |
| `expo-speech-recognition` | 音声入力（マイク権限） |
| `expo-sensors` | 気圧計（スピードメーターの標高計測に使用） |
| `expo-battery` | バッテリー残量 / 充電状態 |
| `expo-brightness` | 画面輝度の制御 |
| `expo-sharing` | ファイル / データの共有 |
| `expo-haptics` | 触覚フィードバック（スピードメーターの操作時に使用） |

Android の権限は `app.json` で次のように指定しています。

- `expo-location` の config plugin に
  `isAndroidBackgroundLocationEnabled: true` / `isAndroidForegroundServiceEnabled: true`
  を指定 → `ACCESS_BACKGROUND_LOCATION` / `FOREGROUND_SERVICE` /
  `FOREGROUND_SERVICE_LOCATION` が**自動付与**されます
- `expo-speech-recognition` は `RECORD_AUDIO` を、`expo-notifications` は
  `POST_NOTIFICATIONS` を自動付与します
- 同じ内容を `android.permissions` にも明示しています
  （`ACCESS_COARSE_LOCATION` / `ACCESS_FINE_LOCATION` /
  `ACCESS_BACKGROUND_LOCATION` / `FOREGROUND_SERVICE` /
  `FOREGROUND_SERVICE_LOCATION` / `POST_NOTIFICATIONS` / `VIBRATE`）

### ローカルネイティブモジュール（MediaController / PipMode）

`modules/` 以下のディレクトリは `expo-modules-autolinking` が**自動で探索**するため、
`package.json` に追加する必要はありません
（`npx expo-modules-autolinking resolve --platform android` で検出を確認できます）。

#### `modules/media-controller`（外部メディア制御）

- `MediaControllerModule.kt` は `AudioManager.dispatchMediaKeyEvent()` に
  `KEYCODE_MEDIA_PLAY_PAUSE` / `KEYCODE_MEDIA_NEXT` / `KEYCODE_MEDIA_PREVIOUS` を送ります。
  OS 側が接続中のメディアアプリ（Spotify など）へ操作が伝わります
- Android は **押下 (`ACTION_DOWN`) と抬起 (`ACTION_UP`) の 2 つ**を送らないと
  キー押下として扱われないので、必ず 2 つ続けて投げています
- JS 側は `src/services/mediaControl.ts` が薄いラッパです
  （Expo Go や iOS で呼んでも例外になりません）

```ts
import { dispatchMediaCommand } from '../services/mediaControl';

dispatchMediaCommand('playPause');
dispatchMediaCommand('next');
dispatchMediaCommand('previous');
```

#### `modules/pip-mode`（ピクチャーインピクチャー）

- `modules/pip-mode/app.plugin.js` は **config plugin** で、
  `AndroidManifest.xml` の MainActivity に
  `android:supportsPictureInPicture="true"` を足し、
  `android:configChanges` に `screenSize|smallestScreenSize|screenLayout|orientation` を
  **追加**します（Expo が既定で設定している値へ追記するので、既存の値は消えません）
- `app.json` の plugins には `"./modules/pip-mode/app.plugin.js"` を指定しています
- `PipModeModule.kt` は **Android 12 (API 31) 以降**で使える
  `PictureInPictureParams.Builder()` で画面比（既定 16:9）を設定し、
  UI スレッドで `Activity.enterPictureInPictureMode()` を呼びます
- 小窓の画面比は PiP の仕様上 1:2.39 〜 2.39:1 に収める必要があるため、
  指定された値はこの範囲へ丸めてから使います

```ts
import { enterPictureInPictureMode } from '../services/pictureInPicture';

await enterPictureInPictureMode();
```

### メディア操作バー（YouTube Music / Spotify などの操作）

`src/components/MediaControlBar.tsx` が、
**コンパクトなバー**（⏮ 前の曲へ / ⏯ 再生・一時停止 / ⏭ 次の曲へ）を
描きます。配色は `useAppTheme()` なので、ライト / ダークに自動的に追従します。

- **表示位置（暫定）**: **ナビ中（`mode === 'navigating'`）かつ PiP 小窓でないときだけ**、
  地図右中央のフローティングボタン群（現在地追従 / 音声ミュート / PiP）の
  **上**に横向きで並びます。
  ホーム画面の検索バーなどと重ならないよう、
  ホーム画面では表示しません
- 絶対位置 (`position: 'absolute'`) は使わず、
  `src/components/NavFloatingButtons.tsx` の中で通常レイアウトとして置いています
  （ボタン群は `alignItems: 'flex-end'` なので 44px のボタンは右端にそろい、
  幅の広いメディアバーだけ左へ広がります）
- **操作**: `src/services/mediaControl.ts` の `dispatchMediaCommand()` が
  `modules/media-controller` のネイティブモジュール経由で
  `PLAY_PAUSE` / `NEXT` / `PREVIOUS` のメディアキーを送ります
- **再生/一時停止のアイコン**は押すたびに反転します
  （OS から現在の再生状態を取得できないため、押した内容をそのまま表示しています）
- **対応していない端末では出しません。** `isMediaControlAvailable()` が false の
  ときはバーを描画しないので、バーの幅が余白になることはありません
- **設定画面**の「メディアコントローラー表示」を OFF にすると、
  ホーム画面・ナビ中のどちらにも出しません

### PiP（小窓）モードと小窓専用レイアウト

ナビ中の右側ボタン群にある **PiP ボタン**（横向き端末のアイコン）を押すと、
画面が Android のピクチャーインピクチャー（小窓）へ移行します。

- **対応可否の判定**: `usePictureInPictureSupported()` が端末ごとに一度だけ調べます。
  非対応端末（Android 12 未満）ではボタンを描画しません
- **小窓中かどうかの判定**: `useIsPipWindow()` が `useWindowDimensions()` の
  **画面高**を監視し、`PIP_MAX_HEIGHT`（350dp）を下回ったら小窓中と判定します。
  `MainActivity` には画面系の `configChanges` が指定してあるので、
  小窓へ移行しても Activity は作り直さず寸法だけが変わります
- **小窓専用の表示**: 小窓中は **地図 ＋ 上部の次の曲がり角の矢印＆距離だけ** に
  切り替わります。通常のナビ下部パネル、各種のフローティングボタン、
  スピードメーター、メディア操作バーは自動的に隠れます
  （`NavBanner` の `compact` プロパティで、矢印アイコンを 32px・距離を 18px に縮めます）
- **全画面へ戻ると** 通常の UI に自動復帰します
- **設定画面**の「ナビ中のPiPボタン表示」を OFF にすると、PiP ボタンを出さなくなります

### 自転車用スピードメーター（サイクルコンピュータ）

- 移動手段が「自転車」（`travelMode === 'cycling'`）のあいだ、
  地図画面の左端に **現在の速度だけ** を示すコンパクトなバッジを出します
  （ホーム / ルート選択 / ナビ中の 3 モード。検索シートやメニューで
  地図が隠れるモードでは出しません）
- 速度の求め方:
  - 実測: GPS の `coords.speed` (m/s) を km/h へ換算します。止まっているときは `0.0`
  - デモ走行: `useDemoDriver` が計算した疑似速度 (`useLocationStore.demoSpeedMps`)
    をそのまま km/h へ換算します。位置の変化から推定し直さないので、
    **表示の速度と実際に進んでいる距離が必ず一致**します
  - `coords.speed` が取れないときだけ位置の変化から求めます。
    このときは **測位精度より小さい移動はノイズ** とみなして停止扱いにします
- タップで詳細パネル（サイクルコンピュータ）が開きます:
  現在速度 / 平均速度 / 最高速度 / 走行距離 / 走行時間 / 現在標高 / 獲得標高 + データリセット
  - 平均速度は **移動中の時間** を母数にして求めます
  - 走行時間は止まっている時間も含みます
  - もう一度タップ（速度の表示部分）または閉じるボタンでコンパクト表示へ戻ります
- 開閉は **React Native 標準の `Animated`** でアニメーションします
  （**230ms** / `Easing.out(Easing.cubic)`）。
  コンパクトなバッジは縮みながら消え、詳細パネルはフェードインしながら
  広がります。閉じる時は逆に縮んで元へ戻ります
  - **バッジを消し終えてから詳細パネルを出します**。
    同じ位置 ( 左上 ) に描かれる両者が重なったまま半透明になると、
    文字が二重に見える ( 残像 ) ためです。重なるのはほんの一瞬だけです
  - 展開・収納の起点は **速度バッジの左上位置** です
    （`transformOrigin: 'top left'`）。パネルの位置が移動してから現れるのではなく、
    速度バッジのある場所からそのまま広がる動きになります
  - **影 ( `elevation` ) は大きさの変形と分けて動かします**。
    Android の影は `transform: scale` に追従しないので、
    先に影を出すと元の大きさの輪郭だけが残ります。
    バッジは縮み始める前に影を消し、パネルは大きさが落ち着いてから影を戻します
  - 開閉中は非表示側を押せないよう `pointerEvents` と
    アクセシビリティの非表示属性を切り替えます
    （閉じている途中はバッジがまだ見えないので、Tap を受け付けません）
- 標高は `expo-sensors` の `Barometer` から求めます。
  Android の気圧計には標高の相対値が含まれないため、
  国際標準大気の式 `44330 × (1 − (p / 1013.25) ^ 0.1903)` で算出します
  （気圧計が無い端末では `--` のままになります）
- 獲得標高は **2m 以上の差**で判定するヒステリシス方式です
  （気圧計のノイズで数え上昇することもありません）
- 計測は `src/hooks/useCycleComputer.ts` が担当し、値は `src/store/useCycleStore.ts`
  （Zustand）に蓄えます。**250ms ごとにまとめて反映**するため、
  GPS の更新頻度にかかわらず画面の再描画は抑えられます
- 速度計は **「現在速度だけ」のバッジ**です。
  詳細パネルを開いても地図の操作は妨げません（パネルのある範囲だけタップを拾います）

### 自動走行レコーディング（時速 7km 以上）

ナビ中かどうかに関係なく、**移動を検知したら自動で走行記録を残す**機能です。
設定画面の「自動走行レコーディング」を ON にすると、バックグラウンドで位置情報を
監視し始めます。記録中はホーム画面などに **赤い録音ドット付きの
「● 記録中 2.4km」バッジ** を出し、記録の統計や手動停止はバッジから行えます。

#### 記録の開始・終了の判定

| 条件 | しきい値 | 内容 |
| --- | --- | --- |
| 記録を開始 | **7.0 km/h 以上を 15 秒連続** | 「走行記録中（Recording）」状態へ。Android の通知バーに **「🚴 走行を記録中...」** の通知を表示します |
| 記録を終了 | **6.0 km/h 未満（停止・徒歩を含む）が 1 分 30 秒継続** | 走行データ（開始/終了日時・総距離・走行時間・平均速度・最高速度・獲得標高・座標トラック）を端末へ保存します |
| 記録を終了 | バッジの「記録を終了」をタップ | 手動停止も同じように保存します |

- 判定のロジックは `src/utils/rideRecorder.ts`（副作用のない純粋関数）に分けて
  あるので、Node から単体テストしています（`npm run check:rides`）
- **開始のしきい値を 7km/h に上げているのは、徒歩での誤爆を防ぐためです。**
  時速 5km くらいの徒歩では記録が始まりません
- 速度は GPS の `coords.speed` を使い、取得できない測位では位置の変化から
  推定します（測位精度より小さい移動はノイズとして扱います）
- 獲得標高は **2m 以上の差**で判定するヒステリシス方式です
  （GPS 標高のノイズで数え上昇することもありません）
- 記録中は位置情報が **1m ごと / 1 秒ごと**（測位精度は `BestForNavigation`）に
  届きます。座標サンプルは
  `active-track.jsonl` へ **1 点 1 行で追記** するので、走行中にファイル全体を
  書き直す必要がありません
- **時速 6km 未満（停止・徒歩）で 1 分 30 秒続けば**記録を終了して保存します。
  ゆっくり歩いているあいだは待ち時間がリセットされないため、
  自転車から降りて歩いていても必ず記録が終わります

#### 低速タイマーが途切れない仕組み

低速（6km/h 未満）が始まった時刻は **`lowSpeedStartTime`** として
レコーダ状態として保持します。バックグラウンドタスク
（`expo-task-manager`）や画面の再レンダリングでタイマーが
リセットされても、待ち時間が途切れないためです。

- この値は `active.json` へも保存されるので、**アプリが終了されても残ります**
- 記録中は **5 秒ごと**に `shouldAutoStopRide()` で判定し、
  `now - lowSpeedStartTime >= 90000` になったら記録を終了して保存します
  （測位が届かないあいだでも確実に終了できます）
- `lowSpeedStartTime` を `null` に戻すのは **速度が 6.0 km/h 以上に復帰したときだけ**です
- 画面側は Zustand の `RideProgress.lowSpeedStartTime` でも同じ値を確認できます

#### バックグラウンドでの動かし方

- `expo-task-manager` の `defineTask` でバックグラウンド位置情報タスク
  (`personalnav-ride-recording`) を定義しています
  （`src/services/rideBackgroundTask.ts` を `App.tsx` で読み込み）
- 位置情報は **`expo-location` のバックグラウンド更新**で取得します
  (`startLocationUpdatesAsync`)。**フォアグラウンドの `watchPositionAsync` とは
  別の経路**なので、同じ測位を二重に数えることはありません
- Android 14 以降は位置情報のフォアグラウンドサービスに通知が必要です。
  `app.json` の `expo-location` config plugin で
  `isAndroidBackgroundLocationEnabled` / `isAndroidForegroundServiceEnabled` を
  指定し、通知アイコンには **96x96 の白抜き PNG**
  (`assets/foreground-service-icon.png`) を渡しています
  （色付きの画像だと白い豆腐になります）
- **記録中の通知**は `expo-notifications` の即時表示
  (`scheduleNotificationAsync` + `trigger: { channelId }`) を使い、
  記録が終わったら `dismissNotificationAsync` で消します

#### 権限の要求（Android 11 以降）

1. 位置情報（フォアグラウンド）の権限
2. 通知の権限（Android 13 以降）
3. 位置情報の **バックグラウンド権限（「常に許可」）**
   → Android 11 以降は OS の設定画面が開きます。その旨を Alert で案内してから
   `requestBackgroundPermissionsAsync()` を呼びます
   （ユーザーが設定画面で「常に許可」を選ぶまで結果は返りません）
4. アプリが前面に戻ったとき（`AppState` の `active`）に権限を確かめ直し、
   「常に許可」になっているときだけバックグラウンド監視を動かします

#### 保存先と GPX 書き出し

記録は `expo-file-system` で `Paths.document/rides/` へ保存します。

| ファイル | 内容 |
| --- | --- |
| `index.json` | 走行記録の一覧（要約のみ。座標トラックは含まない） |
| `ride-<id>.json` | 走行記録 1 件の全文（統計 + 座標トラック） |
| `active.json` | 記録中の状態（開始時刻・距離・通知 ID など） |
| `active-track.jsonl` | 記録中の座標トラック（1 点 1 行の JSON） |

- 記録が終わると `index.json` へ先頭へ追加します。一覧は要約だけを読むので
  高速に描画できます
- 記録中にアプリが強制終了された場合は、次に開いたとき **最後の測位から
  3 分以上経っていれば記録を自動で終了** して保存します
- GPX の書き出しは `src/utils/gpx.ts`（GPX 1.1 の生成）と
  `src/services/rideExport.ts`（ファイル作成 + `expo-sharing`）が担当します。
  書き出した `.gpx` は Garmin / Strava などのアプリへ共有できます

> **注意**: バックグラウンドタスクとフォアグラウンドサービスは
> **Expo Go では動きません**。開発ビルド（`npx expo run:android` または
> EAS Build）が必要です。

### 音声検索（マイクボタン）

ホーム画面の検索バー右端と、検索シートの入力欄右端に **マイクボタン** を置いています。
押すと `expo-speech-recognition` で音声入力を始めて、認識したキーワードで
そのまま場所検索を実行します。

| 処理 | 担当 |
| --- | --- |
| マイクの権限要求・音声認識の開始・停止・中断 | `src/services/voiceSearch.ts` |
| 認識状態とリアルタイム文字の保持 | `src/store/useVoiceStore.ts` |
| マイクボタン（ホームの検索バー / 検索シートで共用） | `src/components/MicButton.tsx` |
| 「お話しください...」のモーダル（波紋 + リアルタイム文字） | `src/components/VoiceSearchModal.tsx` |

- 言語は `lang: 'ja-JP'`、`interimResults: true`、`continuous: false`（1 回の発話のみ）で
  認識します。`continuous` にするとAndroid 12 以下では動きません
- 認識が終わると **検索語をセットしてから検索画面を開きます**
  （`setQuery()` → `openSearch()` の順）。順序を逆にすると
  入力欄が空のまま検索が走ってしまいます
- 音声認識は **Expo Go では使えません**（ネイティブモジュール）。
  開発ビルド（`npx expo run:android` または EAS Build）が必要です
- `expo-speech-recognition` は読み込んだ時点で `requireNativeModule()` を呼ぶため、
  **必要なタイミングで読み込む** ようにしています
  （`src/services/voiceSearch.ts` の `loadSpeechModule()`）。
  こうすると、ネイティブモジュールが無い環境で起動しても落ちません
- 権限を拒否されたときや認識に失敗したときは、
  理由をトーストで表示します

### 画面輝度の自動制御と省電力モード

設定画面の「画面」セクションの **「ナビ中の画面輝度自動調整」**（既定は OFF）を
ON にすると、ナビ中のあいだだけ画面の明るさを自動で調整します。

| 状態 | 明るさ |
| --- | --- |
| ナビ中・ライトテーマ | `0.95`（昼間に見やすい明るい値） |
| ナビ中・ダークテーマ | `0.65`（夜に眩しくない暗い値） |
| ナビ終了後 | 元の明るさへ戻す（Android は `restoreSystemBrightnessAsync()`） |

- 処理は `src/hooks/useScreenBrightness.ts` から `src/services/brightness.ts` を介して
  `expo-brightness` の `setBrightnessAsync()` を呼びます
- Android の `setBrightnessAsync()` は **アプリごとの明るさ** の上書きなので、
  端末設定を書き換える `setSystemBrightnessAsync()` は使いません
  （権限 `WRITE_SETTINGS` も不要です）
- iOS には `restoreSystemBrightnessAsync()` がないため、
  変更前の値を覚えておいて書き戻します
- **バッテリー残量が 20% 以下** になると（`expo-battery` の
  `addBatteryLevelListener()` と `getBatteryLevelAsync()` で監視）、
  明るさを `0.45` まで抑えて
  「バッテリー残量低下のため省電力モードに切り替えました」とトーストで知らせます
- 判定と計算は `src/utils/brightness.ts`（純粋関数）に分けてあるので、
  `npm run check:brightness` で Node から検証できます

### 設定の反映先

| 設定 | 反映先 |
| --- | --- |
| 配色 (システム / ライト / ダーク) | `useAppTheme()` → 全画面 + 地図スタイル（`<Map key={theme}>` で作り直す） |
| 既定の移動手段 | `selectDestination()` がルート選択画面を開くときにtravelMode を設定 |
| デモ走行の速度 | `useDemoDriver` が疑似位置を動かす速さ |
| 音声案内（ミュート） | `NavFloatingButtons` のミュートボタン + `src/services/voice.ts`（ミュート中は再生しない） |
| メディアコントローラー表示 | `NavFloatingButtons` が `MediaControlBar` を描画するか（OFF なら非表示。ホーム画面では常に非表示） |
| 画面スリープ防止 | `useKeepScreenAwake` が `expo-keep-awake` でナビ中だけ画面を消灯させない |
| ナビ中のPiPボタン表示 | `NavFloatingButtons` が PiP ボタンを描画するか（OFF なら非表示） |
| 自動走行レコーディング | `useRideRecording` がバックグラウンドの位置情報監視を開始/停止（OFF なら監視しません） |
| ナビ中の画面輝度自動調整 | `useScreenBrightness` がナビ中だけ `expo-brightness` で明るさを調整（OFF なら端末設定のまま） |

### ルート取得の挙動

出発地が「現在地」の場合、ルート取得は **リクエスト開始時点の座標で固定** します
（`useRoutePlanner` が `useLocationStore.getState().position` を読み取る）。
これにより、ナビ中に GPS が動くたびにルートを取り直す（旧実装のバグ）を防いでいます。

#### 画面を戻したときの通信中断

ルート検索（ORS / OSRM への `fetch`）は `AbortController` で管理しています。

- `useRoutePlanner` が `AbortController` を 1 つ持ち、
  `fetchRoute()` に `signal` として渡します
  （`src/services/routing.ts` は外部の `signal` と内部の 20 秒タイムアウトを
  まとめて `abort()` します）
- **ルート選択画面 (`route_select`) を離れた瞬間に**進行中の `fetch` を `abort()` します。
  そのため、**画面を戻したあとに遅れて青い線（ルート）が表示されることはありません**
- 目的地の変更・画面のアンマウントでも `abort()` します
- 通信が完了しても、次の条件をすべて満たすときだけ地図へ反映します
  - `abort()` されていない
  - リクエスト番号が最新（目的地の変更で破棄されていない）
  - 現在のモードが `route_select`
  - 選ばれている目的地の `id` が一致している
- 中断 (`AbortError`) はエラーとして表示しません
  （ユーザーが画面を戻しただけなので）
- **中断はフォールバックに流しません。** `AbortError` はそのまま呼び出し側へ
  再送出し、OSRM へ切り替えません（ユーザー操作による中断を「経路なし」扱い
  にすると、破棄されたはずの古いルートが返ってくるため）

#### ORS 優先 → OSRM フォールバック

`fetchRoute()`（`src/services/routing.ts`）は **ORS を先に試し、駄目なら OSRM** に回します。

```
fetchRoute(origin, destination, travelMode, signal, waypoints)
  └─ fetchOrsRoute()   → 経路が取れたら返す / 取れなければ null
       └─ fetchOsrmRoute()  → OSRM 公開サーバーから取得
```

ORS から OSRM に切り替える条件は次のとおりです（**例外は投げません**）。

| 条件 | 判定 |
| --- | --- |
| API キーが未設定 | `EXPO_PUBLIC_ORS_API_KEY` が空なら通信せず即座にフォールバック |
| 認証エラー | HTTP 401 / 403 |
| 無料枠の上限 | HTTP 429（日次リクエスト上限） |
| サーバーエラー | HTTP 5xx（`fetchWithRetry` が再試行したうえで失敗） |
| 通信エラー | タイムアウト・ネットワーク断 |
| 経路が見つからない | 200 応答だが `features` が空 |

- 429 は **再試行しません**（枠を使い切ってもう一度試しても通らないため）。
  `fetchWithRetry` は 429 / 4xx をそのまま返し、5xx とネットワークエラーだけを再試行します
- キー未設定のときは **ネットワーク待ちなしで** OSRM へ切り替わります

### カメラ更新の間引きと追従

ナビ中はコンパスが 1 度単位で更新されるため、位置移動 2m 未満かつ方位変化 3° 未満の
更新ではカメラを動かしません。連続して `easeTo` が中断されると動きが不自然になるためです。

- 追従カメラのアニメーションは **950ms**（`CAMERA.navigationFollowDuration`）で、
  **等速**（`CAMERA.followEasing` = `'linear'`）です。
  位置更新は 1 秒ごとなので、次の更新が来る前に前のアニメーションがほぼ終わり、
  GPS の更新間隔がそのままカメラの動きの切れ目になりません
- 自車マーカーはカメラと同じく **950ms** のリニア補間ですが、
  こちらは **`requestAnimationFrame` で 60fps** に描画します
  （`src/utils/smoothPosition.ts`。補間の窓口は `SMOOTH_POSITION_DURATION_MS`）
- MapLibre GL JS の `animationMode: 'linearTo'` / `animationDuration` は
  **React Native バインディングには存在しない**ため、
  対応する `easeTo({ duration, easing: 'linear' })` を使っています
- 現在地マーカーは **画面下寄り** に置きます。MapLibre の `padding` はカメラの
  注視点をずらすもので、`top` に画面高の 42% を入れると注視点は画面高さ 71% の
  位置（下から約 29%）に来ます。`bottom` を入れると注視点が上へ寄るため使えません
  （ネイティブ実装 `TransformState::getCenterOffset` の式は 0.5 × (top − bottom)）
- 「現在地へ移動」ボタンでも同じ余白を使うので、追従を再開したときも
  マーカーの位置は変わりません

### React 19 / ESLint

`eslint-config-expo` (SDK 58) の `react-hooks/*` ルール（`purity` / `immutability` /
`refs` / `set-state-in-effect`）に対応しています。

- 到着予定時刻 (`routeEta` / `routeEtas`) は**ストアのアクション内**で計算しています
  （React 19 では render 中の `Date.now()` が `react-hooks/purity` でエラーになります）
- ボトムシートの `Animated.Value` は `useState` の初期値として保持し、ドラッグ量だけを
  `useRef` で持っています
- 地図スタイルの読み込み完了フラグは `loadedTheme` で持ちます
  （`styleReady` を `useEffect` 内で `setState` すると `react-hooks/set-state-in-effect`
  でエラーになるため、`loadedTheme === mapTheme` で判定します）

### バージョン番号の運用

- バージョンは `app.json` の `expo.version` と `package.json` の `version` の
  **2 か所**に保持しています（`scripts/bump-version.mjs` が両方を同時に更新）
- 表記は **`0.x.x`**（0.1.0 → 0.1.1 → 0.1.2 …）のSemantic Versioning 形式です
- **修正や機能追加のたびに patch 番号を自動で 1 つ上げる**運用です。
  `npm run version:bump` を実行すると、両ファイルの patch が同時に増えて
  `0.1.1` → `0.1.2` のようになります。
  バージョン文字列を手で書き換えることはしません
- メニュー画面に表示するバージョンは `Constants.expoConfig?.version` から取得しています
  （`Constants.expoVersion` は SDK のバージョンなので使いません）

---

## 9. ライセンス

このプロジェクトは個人利用目的のサンプルです。地図データ © OpenStreetMap contributors
(ODbL)、ルーティングには OpenRouteService / OSRM / GraphHopper Routing を使用。
公開 API の利用規約を確認の上、用途に合わせて利用してください。
