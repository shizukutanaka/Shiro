# Shiro 機能地図（FEATURE-MAP）

白モデル（内蔵の手続きマネキン、または自分の画像・動画素材）を好きな背景画像にスワップ合成するキャラクタークリエイト風アプリの機能地図。曖昧な報告から該当箇所へ辿り着くための索引で、値は全て現行コード・UI・テストから起こした（2026-12-12、main 06773f9 時点）。

構成: `index.html`（UI）／`app.js`（全ロジック。純粋関数は `ShiroLib` に集約）／`sw.js`（Service Worker）／`desktop/main.js`（Electron 殻）／`test.mjs`（テストゲート）。

## 1. 機能一覧

### 素材の読み込み

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 背景画像を選ぶ | パネル上段「背景画像を選ぶ」ラベル | `#bg-file`（input[type=file], accept=image/*） | 合成先の背景になる。未選択時は既定のグラデーション背景 |
| モデル画像/動画を選ぶ | パネル上段「モデル画像/動画」ラベル | `#model-file`（accept=image/*,video/*） | 白モデルの代わりに自分の素材を合成。動画は mp4 / webm / mov 等 |
| モデルを白モデルに戻す | 「モデルを白モデルに戻す」ボタン | `#btn-model-reset` | 内蔵マネキンに戻る |
| 背景を消す | 「背景を消す」ボタン | `#btn-bg-reset` | 背景画像を外す（`state.bg = null`。既定のグラデーション背景に戻る。シェーダー選択は変わらない） |

### モデルとパラメーター

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| パラメータースライダー（14種） | パネル中段 `#sliders` に自動生成 | `#sl-<キー>`（input[type=range], 0〜1・step 0.01）。定義は `app.js` の `SLIDERS` / `NUM_KEYS` | キー: height（モデル身長）・headSize（頭の大きさ）・shoulder（肩幅）・armLen（腕の長さ）・legLen（脚の長さ）・tone（モデルトーン）・line（輪郭の太さ）・animSpeed（動きの速さ）・x（位置 X）・y（位置 Y）・scale（モデル倍率）・opacity（モデル不透明度）・keyThresh（白抜き強度）・keySoft（白抜きぼかし） |
| 左右反転 | 「左右反転」チェックボックス | `#chk-flip`（パラメーター `flip`） | |
| ランダム生成 | 「ランダム」ボタン（primary） | `#btn-random`、`ShiroLib.randomParams` / `mulberry32` | 全数値パラメーターをシード付き乱数で一括生成。押すたびに新しいシード |
| マネキン描画 | キャンバス | `#stage`（canvas 1280×720）、`ShiroLib.skeleton` / `mannequinPose` / `drawMannequin` | 関節スケルトンを正規化空間で計算し capsule 描画。アニメーションは時刻 t の決定論的関数 |

### アニメーション・背景の合わせ方

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| アニメーション切替 | 「アニメーション」セレクト | `#sel-anim`、`ANIMS` | idle（待機）／wave（手を振る）／walk（歩く）／dance（ダンス）／still（静止）の5種 |
| 背景の合わせ方 | 「背景の合わせ方」セレクト | `#sel-bgfit`、`FITS` | cover（全体を覆う）／contain（全体を表示） |

### 背景シェーダー（AQUA 由来）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| シェーダー選択 | 「背景シェーダー（AQUA 由来）」セレクト | `#sel-shader`、`SHADER_PRESETS` | なし／aqua-flow（Aqua Flow）／aurora（Aurora）／plasma（Chromatic Plasma）／ripple（Ripple）／crystal（Crystal Voronoi）の5種。描画は背後の `#glbg`（canvas 1280×720、WebGL） |
| シェーダー個別パラメーター | 選択時に `#shader-ui` 内へ自動生成 | `#shader-params`、`parseShaderParams`（`// @param name [min, max, default]` 注釈から生成、最大8個） | 各シェーダー3個: aqua-flow=flow/detail/hue、aurora=bands/speed/soft、plasma=scale/warp/chroma、ripple=freq/speed/sharp、crystal=cells/edge/glow |
| 基調色 | 「基調色」スウォッチ（6色） | `#shader-palettes`、`SHADER_PALETTES` | aqua／purple-pink／green-mint／orange-red／yellow-green／mono |
| シェーダーの速さ | スライダー 0〜3（step 0.01、既定 1） | `#shader-speed`、`#out-shader-speed` | |
| 再生/一時停止 | 「シェーダーを一時停止」ボタン | `#btn-shader-play` | |
| 選択の保存 | 自動 | localStorage キー `shiro.shader.v1`（`SKEY`）、`clampShaderState` | シェーダー ID・基調色・パラメーター・速さ・再生状態を保存。壊れた保存値は検証して既定へ |

### お気に入り

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| お気に入りに保存 | 「お気に入りに保存」ボタン → 名前入力ダイアログ | `#btn-fav`、`#fav-dialog` / `#fav-form` / `#fav-name` / `#fav-cancel`、`truncateFavName` | サムネイル付きで localStorage（キー `shiro.favs.v1`、`FKEY`）へ保存。名前はページ内ダイアログで入力（`prompt()` は使わない） |
| お気に入り一覧・適用・削除 | 画面下部のお気に入りバー | `#fav-bar`（`.fav` 要素、削除は `.del` ボタン） | クリックで適用。バーは横スクロール |
| 書き出し（JSON） | 「お気に入りを書き出し」ボタン | `#btn-fav-exp`、`serializePreset` / `parseFavList` | プリセット形式は `{v:1, name, params}` |
| 読み込み（JSON） | 「お気に入りを読み込み」ラベル | `#fav-file`（accept=application/json）、`parseFavList` | 他者入力として検証・クランプして取り込む。保存失敗（容量超過）時は画面・保存値ともロールバック |

### 出力

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| PNG 保存 | 「PNG保存」ボタン | `#btn-png`、`embedWorkInPng` | 合成結果を PNG で保存。作品状態が tEXt チャンク（キーワード `shiro`）に埋め込まれる |
| 動画を保存（5秒） | 「動画を保存（5秒）」ボタン | `#btn-rec`、`pickMime` / `MIME_CANDIDATES` | MediaRecorder で 5 秒録画（setTimeout 5000ms で停止）。形式は MP4 優先（avc1 → 素の mp4 → webm vp9 → webm の順に isTypeSupported で選択）。未対応環境はエラー表示 |
| 共有（外部アプリ） | 「共有（外部アプリ）」ボタン | `#btn-share` | Web Share API。非対応環境は PNG ダウンロードへフォールバック。共有 PNG にも作品状態が入る |
| 作品PNGを開く | 「作品PNGを開く」ラベル | `#work-file`（accept=image/png）、`extractWorkFromPng` | PNG 内の作品状態を復元して編集再開。作品情報のない PNG は案内を出して読み込まない |

### 共有リンク

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 共有リンクを作る | 「共有リンクを作る」ボタン（primary） | `#btn-share-link`、`#share-link-box` / `#share-url` / `#btn-copy-link` / `#share-msg`、`encodeShareLink` | 作品状態（パラメーター＋シェーダー設定）を URL フラグメント `#s=…`（base64url）に埋め込む。背景画像・モデル素材は含まれない |
| 共有リンクから開く | リンクを開く（起動時に自動判定） | 起動時 `location.hash` → `decodeShareLink`、`#shared-banner` / `#btn-edit-shared` | 復元されるとバナーが出る。「この作品を編集する」を押すと自分の作品として編集開始。壊れたリンクはエラーを表示して既定の状態で起動 |

### PWA・デスクトップ

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| インストール・オフライン起動 | HTTP(S) 配信時にブラウザからインストール | `manifest.webmanifest`、`sw.js`、`registerServiceWorker` | SW は http(s) のみ登録（file:// では登録しない）。キャッシュはアプリシェル7件（`APP_SHELL`: ./・index.html・app.js・manifest・アイコン3件）のみで取得はネットワーク優先。`SW_VERSION` は `0.1.0+1`、キャッシュ名 `shiro-shell-<版数>` |
| デスクトップアプリ | `npm start`（Electron）／配布物（Win=portable exe・Mac=zip・Linux=AppImage） | `desktop/main.js`、`package.json` の `build` | ウィンドウ 1280×860。contextIsolation 有効・nodeIntegration 無効・sandbox 有効・preload なし。外部ナビゲーションと新規ウィンドウは拒否 |

エラー表示は全てパネル上部の `#err` に出る。

## 2. 核の流れ

「最初の成功 = 自分の背景画像の上にモデルが合成されて見えること」。パラメーターの既定値があるため、設定なしで到達できる。操作数はコードと UI から数えた**設計上の値**（実機での実測は未検証）。

| # | 操作 | 識別子 |
|---|---|---|
| 1 | `index.html` を開く（またはデスクトップアプリを起動） | `index.html` / `desktop/main.js` |
| 2 | 「背景画像を選ぶ」を押す | `#bg-file` |
| 3 | ファイル選択で背景画像を選ぶ | `#bg-file` の change |
| — | 合成結果が `#stage` に表示される（= 最初の成功、3操作） | `#stage` |

続く代表的な流れ（同じく設計上の値）:

- **作品を調整する**: スライダー `#sl-<キー>` を動かす／`#sel-anim` で動きを変える（各1操作）。
- **共有リンクで渡す**: `#btn-share-link`（1操作）→ `#share-url` にリンク表示 → `#btn-copy-link`（1操作）。
- **リンクを受け取った側**: リンクを開く → `#shared-banner` 表示 → `#btn-edit-shared`（1操作）で自分の作品として編集開始。
- **別の端末へ持ち運ぶ**: `#btn-png` で PNG 保存 → 送付 → 受け取り側で `#work-file` から開く。

## 3. 上限と定数

| 項目 | 値 | 識別子・場所 |
|---|---|---|
| ステージ（キャンバス）解像度 | 1280×720 | `index.html` の `#stage` / `#glbg` |
| モデル素材の白抜き処理幅 | 最大 960px に縮小して処理 | `app.js`（`Math.min(1, 960 / iw)`） |
| お気に入りの最大件数 | 200件 | `FAV_LIST_MAX` |
| お気に入り名の上限 | 60 UTF-16 コードユニット（サロゲートペアを分断しないよう末尾調整あり） | `truncateFavName` |
| お気に入りサムネイルの上限 | 65,536文字（data: URL） | `FAV_THUMB_MAX_LENGTH` |
| お気に入り読み込みの入力上限 | 1,048,576文字／バイト換算はその3倍 | `FAV_IMPORT_MAX_LENGTH` / `FAV_IMPORT_MAX_BYTES`（ファイル選択時はバイトで事前検査）。localStorage の自己保存値の復元はこの上限の対象外（保存した全件が復元される） |
| 共有リンクのフラグメント上限 | `#s=` を含め 2,000文字（超える場合は切り捨てず生成を拒否） | `SHARE_FRAGMENT_MAX_LENGTH` |
| 共有 URL 全体の上限 | 8,000文字（UI 側の防御） | `SHARE_URL_MAX_LENGTH` |
| 作品PNGの読み込み上限 | 16 MiB（16×1024×1024 バイト） | `WORK_PNG_MAX_BYTES` |
| 動画録画の長さ | 5秒 | `app.js` の録画停止タイマー（5000ms） |
| シェーダーパラメーターの個数 | 1シェーダー最大8個（現行5種は各3個） | `parseShaderParams` |
| 基調色パレット | 6色 | `SHADER_PALETTES` |
| シェーダーの速さ | 0〜3（既定 1） | `index.html` の `#shader-speed` |
| パラメータースライダー | 14種、各 0〜1（step 0.01） | `SLIDERS` / `NUM_KEYS` |
| アプリの版数 | 0.1.0 | `package.json` / `index.html` の meta version |
| Service Worker の版数 | 0.1.0+1 | `sw.js` の `SW_VERSION` |

## 4. 確かめ方

- **全体の回帰**: `node test.mjs`（現行 main 実測: 980 pass / 0 fail。純粋ロジック・UI 起動・PWA・Service Worker の振る舞いまで含む）。README 記載の「836 assertions」は古い数字で、実測はこちらが正。
- **識別子の実在**: 本書の id・関数名・定数名は全て `grep` で `index.html` / `app.js` / `sw.js` / `desktop/main.js` から確認できる。UI の id は `index.html` が正、スライダーは `app.js` の生成コード（`'sl-' + key`）が正。
- **操作数の数え直し**: §2 の表の識別子を辿り、ブラウザで `index.html` を開いて同じ順に操作して数える。実機（スマホ・デスクトップアプリ）での実測は未検証。
- **上限の再確認**: §3 の定数名で `app.js` を grep し、境界値の振る舞いは `test.mjs` の該当節（お気に入り読み込み上限・共有リンク上限・作品PNG・SW のシェル一覧など）で固定されている。
