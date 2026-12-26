# 自前の Android アプリ（`android/`）

Lynx Explorer の代わりに、アプリの bundle を全画面で開く薄いアプリ。画面は全部 Lynx の側にあり、こちらは Lynx に無いもの（覚えておく・写す・聞き取る・選ぶ・戻る）だけを足す。Kotlin、Lynx 4.2.0、Android 10 以上（minSdk 29、target 35）。

## 作る

JDK 17 以上と Android SDK（platform 35、build-tools 35.0.0）が要る。SDK の場所は `ANDROID_HOME` か、`android/local.properties`（git に入らない）の `sdk.dir` で教える。先に、いちばん上で `npm install`。

```sh
cd android
./gradlew :app:assembleRelease   # app/build/outputs/apk/release/app-release.apk
./gradlew :app:testDebugUnitTest # 端末の要らないテスト
```

- bundle とフォントは、組み立てのたびに `rsbuild build` で作って APK に入れる。dev サーバーは要らない。型の誤りがあるとここで止まる。
- アイコンは `src/assets/art/shino-icon-full.jpg` から作る。絵は git に入っていないので、無ければ無地の仮のものになる。
- APK は arm64 だけ。Lynx の svg と markdown の部品に x86_64 版が無い。エミュレーターは Android 11 以上の像なら arm64 を訳して動かせる。
- **署名**: release も、その PC の debug 用の鍵（`~/.android/debug.keystore`、Android のツールが自分で作る）で署名する。手で入れるためのもので、ストア用ではない。鍵はリポジトリの外にあり、`.gitignore` でも `*.jks` と `*.keystore` を除く。別の PC で作った APK は鍵が違うので、上書きできず、入れ直し（つなぎ直し）になる。

### dev サーバーから開く

debug 版だけが、bundle を URL から読める。

```sh
./gradlew :app:installDebug
adb shell am start -n dev.shinochan.app.debug/dev.shinochan.app.MainActivity \
  --es devUrl http://my-pc.example.ts.net:3100/main.lynx.bundle
```

毎回渡す代わりに、`-Pshinochan.devUrl=...` で APK に入れておける。どちらも無ければ、入っている bundle を開く。

debug 版は `dev.shinochan.app.debug` という別のアプリで、release と並べて入る。どんなページでも開けてしまうので、release が覚えている合い鍵には届かないようにしてある。暗号化していない HTTP は、release では `127.0.0.1` と `localhost` だけ、debug ではどこへでも通る。

## 権限

`INTERNET`・`RECORD_AUDIO`・`POST_NOTIFICATIONS` と、送る前の確認の画面と信頼画面で他のアプリの重ねた窓を隠すための `HIDE_OVERLAY_WINDOWS`（Android 12 から。入れたときに許される普通の権限）。ファイルと写真は、システムの選ぶ画面で選ばれたものだけが渡されるので、権限が要らない。

## JS から見えるもの（`src/native/`）

どれも `available` を持ち、Lynx Explorer・web の描画・テストでは `false`。そのとき呼んでも、何も起きないか「無い」が返る（例外は出ない）。

| | できること | 決まり |
|---|---|---|
| `host.ts` | `hostProps()`（版、バーの下に隠れる上下の px、明暗）、`onHostProps`、`onBack`、`onShown`、`setBars` | Explorer では `hostProps()` が `null` |
| `keep.ts` | `get`・`set`・`remove` | AndroidKeyStore の鍵（AES-GCM）で暗号化し、アプリの中に置く。バックアップと機種変更の写しからは外す。読めなくなった値は `null`。`set` が `false` なら残っていない |
| `clip.ts` | `copy` | |
| `ear.ts` | 聞き取り。`state`・`askPermission`・`download`・`start`・`stop`・`cancel`・`on` | 下を見る |
| `pick.ts` | `pickText`・`pickImage` | 文は 64 KB まで、UTF-8 だけ。写真は長い辺 1280 px・600 KB までの JPEG に描き直す（向きは直す。場所や機種の情報は残らない） |
| `sends.ts` | `available`・`open(id)` | 送る前の確認の画面（`docs/connection.md` の「送る前の確認」）を開く。ページは id を渡すだけで、中身を読む・送る・やめるのはホスト |
| `trust.ts` | `available`・`open(kind, id)`・`drawn(ticket)`・`act(ticket, action)`・`close`・`listen`・`pending`・`onMessage`・`onOpen` | 信頼画面（`docs/connection.md` の「信頼画面」）。値を取るのも hash を確かめるのも枠の行を作るのもホストで、ページは `shinoTrust` の事象で受けて描く。ページが頼めるのは、開くたびの ticket での `act` だけ |
| `apps.ts` | `canOpen`・`open(id, theme)`・`cancelOpen()`・`confirmRemind(text, at)`・`onSend`・`answerSend`・`onClosed` | 道具（`docs/connection.md` の「道具」）。`canOpen` は WebView（Chromium）が 110 以上のとき。開いた道具はページの上の overlay で、ページは道具の HTML もトークンも持たない |

### 部屋の画面（`<shino-room>`、0.11.0）

ホストが足す Lynx の部品（`RoomElement.kt`）。描くのは部屋の絵だけで、帯・会話・入力欄・失敗の言葉と［再試行］はページが描く。通信の形と失敗の言葉は `docs/connection.md` の「部屋を見る」。

| | |
|---|---|
| `align` | `top`｜`center`。絵が画面より低いときの置き場 |
| `attempt` | 数。変わったら接続を捨てて、つなぎ直す。最初の値ではつなぎ直さない |
| `bindstate` | `{state, words?}`。`connecting`／`live`／`again`（前の絵を残してつなぎ直している）／`failed`（`words` が画面の言葉。絵は消す） |

置かれたらつなぎ、外されたら切る。アプリが画面から出ると切り、戻るとつなぐ。上に乗ったページの部品に触れた指は、部屋を動かさない（入力欄と同じ当たりの判定、`TextBoxes.guard`）。`NativeModules.ShinoRoom` は、この部品があるという印で、中身は無い。信頼画面はページの別の道なので、開くと部品はページから外れる。

prop の setter（`RoomUI$$PropsSetter`）は、Lynx の注釈処理を使わないので手で書いてある。prop を足すときは、ここにも足す。

### 道具の overlay

`MainActivity` の `FrameLayout` に、`LynxView` の上へ `AppHost` が足す。1 度に 1 つ、閉じれば WebView を `destroy()`。上の帯（「しのの道具: <名前>」と ×）は WebView の外で、道具が何を描いても隠せない。戻る（`OnBackPressedCallback` を開いている間だけ有効にする。ページの戻るより先）で閉じる。activity は `adjustNothing` なので、overlay が IME とバーの insets を受けて下を空ける。道具からの送る頼みは JS の事象 `shinoAppSend`（番号・id・名前・版・文・data の JSON）でページへ行き、ページがターンを送って `answerSend` で答える（15 秒答えが無ければ `lost`）。閉じると `shinoAppClosed`（`closed`・`back`・`gone`・`other`・`page`・`flood`。`flood` は器からの電文が 1 秒に 150 を超えたとき（器はどの 1 秒にも 100 と、閉じるための 32 までしか通さない））。× と戻る（と別の道具を開くとき）は、帯ごとすぐ隠し、器に待っている保存を送らせてから（`flush`→`flushed`、150 ms まで）WebView を壊す。保存は PUT の本文ごとに答え、書けなかった本文の鍵はホストの写しで PC の値に戻す。答えを待つ送りは、閉じたときも 15 秒の `lost` のときも、送ったものとして数える。帯の名前の下に、送った文を「<名前>から: …」で 5 秒出す。開いている間は `LynxView` を読み上げから隠す。`cancelOpen()` は PC から取っている途中の開きをやめる（後から届いた答えは捨て、`open` は `cancelled` を返す）。

### 送る前の確認の画面

`SendActivity`（書き出さない activity。ページの `ShinoSends.open(id)` と、`send` のお知らせの通知から開く）。Android の部品だけで描く。鍵の保管庫の場所とトークンで `GET /v1/sends/{id}` を取り、`canonical` の UTF-8 に sha256 をかけて `hash` と比べ、違えば何も出さない（`SendRules`）。［送る］は中身を並べてから、また前に戻る（`onResume`・窓の focus）たびに 0.7 秒押せない（`ConfirmGate`）。他のアプリの重ねた窓は Android 12 から `setHideOverlayWindows` で隠し、ボタンは上に窓が重なった（一部でも）タップを捨てる（`TouchRules`）。`FLAG_SECURE`。`POST` に `X-Shino-Surface: confirm` を付けるのはここ（`SendDoor`）だけ。`requestId` はメールごとに 1 つ（`SendRequests`、アプリが動いている間と作り直し）。決まりは `SendsTest.kt`（`src/__tests__/fixtures/sends-v1.json` の見本を使う）。

### 信頼画面

決めるのは `TrustMachine`（Android に頼らない。JVM の試験 `TrustMachineTest.kt`）で、`TrustHost`（`MainActivity` の中）は主スレッド・時計・窓・PC への問い合わせをつなぐだけ。ページの `/confirm/{kind}/{id}` が `ShinoTrust.open` を呼ぶと、道具の overlay を閉じて開けなくし（`AppHost.blocked`）、`FLAG_SECURE` と（Android 12 から）`setHideOverlayWindows(true)` を付け、`GET /v1/trust/{kind}/{id}` を取る。hash が合えば ticket を作り、枠の行（`TrustSlots`）と書き添え（`TrustNote` が通したものだけ）をページへ送る。ページが描いた（`drawn`）後、画面が前にあり窓に focus があれば 0.7 秒で［送信］を有効にする。上に窓が重なったタップは `dispatchTouchEvent` で捨て、ページに `obscured` を知らせる。閉じると、付ける前に無かった守りだけを外す。`send` の通知は書き出さない `TrustRelay` を開き、それが `MainActivity` をこのプロセスだけの合い札（`TrustPass`）付きで開く（`MainActivity` は書き出してあるので、合い札の無い `trust` の extra は捨てる）。ページが受ける用意をしていれば信頼画面へ、していなければ 8 秒まで待って `SendActivity` を開く。404 `no_route`（古い PC）も `SendActivity`。決まりは `TrustTest.kt`（`src/__tests__/fixtures/phone-trust-v1.json` の見本を使う）。

### 取り消しの押下（`ShinoUndo`、R3）

`UndoModule.press(id, done)`。ページが記録の id を言うと、`UndoHost`（作業用のスレッド 1 本）が `SendDoor.undo(id)` で `POST /v1/undos/{id}`（本文 `{}`、`X-Shino-Surface: confirm`）を送り、PC の状態コードと本文をそのまま主スレッドでページへ返す（499 は応答なしで、本文は通信エラーの文）。id が UUID でなければ何も聞かない（400）。印を付ける場所は、送る確認と同じ `SendDoor` の 1 か所だけ（`SendsTest.kt` が調べる）。決まりは `SendsTest.kt`（`SendDoorTest`）。

### 「今日は続ける」の押下（`ShinoCost`、R4）

`CostModule.press(requestId, done)`。ページが押しごとの UUID を言うと、`CostHost`（作業用のスレッド 1 本）が `SendDoor.continueToday(requestId)` で `POST /v1/usage/continue-today`（本文 `{"requestId": …}`、`X-Shino-Surface: confirm`）を送り、PC の状態コードと本文をそのまま主スレッドでページへ返す（499 は応答なしで、本文は通信エラーの文）。UUID でなければ何も聞かない（400）。印を付ける場所は `SendDoor` の 1 か所のまま（`at` が POST に付ける。`SendsTest.kt` が調べる）。同じ `requestId` の再送は PC が 1 度しか数えないので、ページは押しが成らなかった間それを使い回す。

### 承認待ちの答え（`ShinoHold`、R6）

`HoldModule.answer(id, answer, hash, done)` と `HoldModule.batch(answer, items, done)`。ページが承認待ちの id（バッチは `[{id, hash}]` の JSON）と答え（`yes`／`no`）と、**見せている文から計算した hash** を言うと、`HoldHost`（作業用のスレッド 1 本）が `SendDoor.hold` で `POST /v1/holds/{id}`（本文 `{answer, hash}`）、`SendDoor.holdBatch` で `POST /v1/holds/batch`（本文 `{answer, items: [{id, hash}]}`、id と hash のほかは送らない）を、`X-Shino-Surface: confirm` を付けて送り、PC の状態コードと本文をそのまま主スレッドでページへ返す（499 は応答なしで、本文は通信エラーの文）。id が UUID でない・答えが `yes`／`no` でない・hash が 64 桁の 16 進でない・バッチが 1〜100 件でない、のときは何も聞かない（400）。印を付ける場所は、送る確認・取り消しと同じ `SendDoor` の 1 か所だけ（`SendsTest.kt` が調べる）。決まりは `SendsTest.kt`（`SendDoorTest`）。

### 仕事の押下（`ShinoJob`、J1）

`JobModule.press(id, what, done)`。ページが仕事の id と押下（`stop`／`continue`）を言うと、`JobHost`（作業用のスレッド 1 本）が `SendDoor.job` で `POST /v1/jobs/{id}/stop` または `/continue`（本文 `{}`）を、`X-Shino-Surface: confirm` を付けて送り、PC の状態コードと本文をそのまま主スレッドでページへ返す（499 は応答なしで、本文は通信エラーの文）。id が UUID でない・押下が `stop`／`continue` でない、のときは何も聞かない（400）。このモジュールがあるときだけ、アプリは `can` に `jobs=1` を入れる。印を付ける場所は、送る確認・取り消し・承認待ちと同じ `SendDoor` の 1 か所だけ（`SendsTest.kt` が調べる）。

### 戻る

戻る操作は、まずページに聞く（`onBack`。後から足したものが先）。誰も受けなければ、アプリは後ろへ回る（終わらない）。ページが 0.5 秒答えないときも同じ。会話の画面では、画面の左端からの「戻る」はメニューを開く（右端・戻るボタンはそのまま）。どちらの端かは Android 14 から分かる（`enableOnBackInvokedCallback`）。13 以前は、端から少し内側を右へスワイプする（`src/ui/swipeRight.ts`）。触れた知らせから端を推し量る方法は、知らせが届かないことがあり使えない（Android 12 で確認）。

### 聞き取り

**端末の中だけ**で聞き取る。使うのは `SpeechRecognizer.createOnDeviceSpeechRecognizer`（Android 12 以上）だけで、外へ送るかもしれない普通の認識器には切り替えない。無い端末は `unsupported`。言葉はログに書かない。

- `start()` は回の番号を返し、事象には全部その番号（`round`）が付く。前の回の遅れた事象を見分けるため。
- 回は必ず `end` で終わる。`final` の無い終わり方もある（失敗、`cancel()`、アプリを離れた）。そのとき入力欄には最後の `partial` を残す。
- アプリが画面に出ていないときは、マイクを開かない。離れたら止める。
- 始めて 5 秒、認識器から何も来なければ `failed` で終える。Android 12 は、認識器につながらなくても、ログに書くだけで知らせてこない。
- `unknown` は「日本語のモデルがあるか、まだ分からない」。無いという意味ではないので、また聞く。
- Android 12 では、モデルがあるかを先に聞けない。`ready` と答え、無ければ `start()` の後に `no-model` か `failed` が来る。`download()` は Android 13 から。

## Lynx の標準と変えた所

- `lynx.fetch` の受け手を自前にした（`HttpService.kt`）。Lynx のものは 10 秒黙ると切る。こちらは 30 秒。つながらないときの `status` は、Lynx と同じ 499。
- 入力欄は、上に重なったものへのタップを受けない（`TextBoxes.kt`）。Lynx のままだと、メニューの「設定」を押したとき、下にある入力欄にも届いてキーボードが出た。
- キーボードをしまうと、入力欄から外れる（`MainActivity.kt`）。
- 入っているフォントは、聞かれたらすぐ渡す（`Page.fontsAtOnce`）。Lynx のままだと裏で読み、入力欄は一度しか聞かないので、起動のたびに端末のフォントのままになった。

`keyboardstatuschanged` の高さは、画面の下の端から測ったもの（ナビゲーションバーの分を含む）。

## 確かめたこと（2026-12-14、エミュレーター）

| | どこで |
|---|---|
| 入っている bundle で起動、フォント、上下のバーの下まで描く | Android 15・12 |
| `scripts/fake-door.mjs` とつなぎ、会話を 1 往復、12 秒の待ち | Android 12 |
| 強制終了・上書きの後も、つないだまま。返事の途中で閉じても、開くと続きが来て、止められる | Android 12（つないだままは 15 も） |
| 写真を選ぶ、入力欄の上に出る、送る、会話に出る、返事が来る。PC が断ったときは写真が残る | Android 12 |
| 覚えていることを 1 件だけ忘れてもらう | Android 12 |
| キーボードの上 8 px に入力欄が来る | Android 15・12 |
| 写す、戻る（メニュー・設定・後ろへ回る）、明暗が端末に付いてくる | Android 12 |
| 文のファイル：良いもの、Shift_JIS、70 KB、選ばない | Android 12 |
| 写真：1200 万画素で横倒し・GPS 付き、雑音だけ、透ける PNG、壊れたもの。`<image>` に `data:` で出る | Android 12（写真を選ぶ画面の代わりに、ファイルを選ぶ画面が出る） |
| 20 秒黙った返事、2 MB の JSON の往復 | Android 12 |
| マイクの許可：聞く、断る、もう聞けない。認識器が動かないときの知らせ | Android 12 |
| release のログに、合い鍵・8 桁の数字・会話の文・写真が出ない（つなぐところから、文と写真を送って返事まで。`logcat -b all` を文字列で探した） | Android 12 |

## まだ確かめていないこと

- **本物のスマホでは一度も動かしていない。**
- 信頼画面（0.6.0）は、どこでも動かしていない（JVM の試験と、ページ・偽のサーバーの試験だけ）。入れた後に実機で見ること:
  - [ ] `mail`: 一覧から開く・通知から開く（アプリが動いているとき・止まっているとき）。［送信］は描かれてから 0.7 秒押せない。ホームに出て戻る・通知の引き出しを下ろして戻すたびに、また 0.7 秒。
  - [ ] `mailnote`: 書き添えが「しのの書き添え（確かめていない）」の点線の枠に、値の枠の上に出る。`maillure`: 書き添えが出ない。
  - [ ] `mailcc`: 宛先が「（なし）」、Cc と Bcc が出る。返信の枠が出ない。
  - [ ] 長い本文: 240px の枠の中で最後までスクロールでき、画面のスクロールと取り合わない。本文の地の色で、値の枠と見分けられる。
  - [ ] `--no-trust`: 一覧・通知のどちらからでも確認画面（`SendActivity`）に落ちる。
  - [ ] 他のアプリの重ねた窓（画面の上に出るアプリ）: Android 12 からは隠れる。隠れない版では、重なったタップが捨てられ「他のアプリのウィンドウが重なっているため操作できません」。
  - [ ] 最近のアプリの画面とスクリーンショット: 信頼画面が写らない（`FLAG_SECURE`）。閉じた後の会話の画面は、元のとおり写る。
  - [ ] 信頼画面の間は道具が開かない（「送る前の確認を表示中のため開けません」）。
  - [ ] 答えが無い送信（PC を止める）: ［再送信］で同じ requestId、PC を戻すと本当の状態が出る。
  - [ ] 別のアプリから `trust` の extra で `MainActivity` を開いても、信頼画面にならない。
  - [ ] アプリが止まっているときに送信の通知をタップ: 信頼画面が出て、最近のアプリに ShinoChan が残る（`TrustRelay` は `taskAffinity=""` で、アプリの task の根にならない）。最近のアプリから戻しても、通知の信頼画面が開き直らない（`LAUNCHED_FROM_HISTORY` は合い札を出さない）。
- 送る前の確認の画面（0.5.0）は、どこでも動かしていない（JVM の試験と、ページ・偽のサーバーの試験だけ）。偽のサーバーの `mail` で、通知から・一覧から開く、0.7 秒、送る・やめる・答えが無いときの送り直し、`mailbad` で何も出ないことを見る。
- 道具の overlay・器・橋・リマインドの問いは、どこでも動かしていない（JVM と JS の試験だけ）。`docs/connection.md` の「道具の実機の確かめ」を流す。その一部の計装のテスト（`app/src/androidTest`、`connectedDebugAndroidTest`）は書いただけで、まだ流していない（ビルドもしていない: `androidx.test:runner` を取ってから）。
- `<shino-room>`（0.11.0）は、release 版をエミュレーター（Android 12）で動かした: 絵が出る、二度押しの拡大と移動、吹き出しに触れた指、裏へ回って戻る、切断と再試行、信頼画面で切れて戻る。2 本指の拡大と、読み上げは見ていない。
- 聞き取りそのもの。エミュレーターの認識器にはつながらず、`start()` は `failed` で終わった。`partial`・`final`・`level` が実際に来るところと、Android 13 以上でのモデルの確かめと取り寄せは見ていない。
- Android 13 以上の、写真を選ぶ画面。
- HTTPS（Tailscale Serve 越し）。エミュレーターからは `127.0.0.1` の HTTP だけ。
- Android 15 では、会話の画面でエミュレーターが落ちる（アプリではなく、エミュレーターの絵を描く部分）。会話より先は Android 12 で見た。
