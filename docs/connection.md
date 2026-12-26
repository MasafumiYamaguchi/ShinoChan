# 会話の頭脳につなぐ方法

2026-12-13 に決めた。文字で話す。2026-12-14 に、アプリでは声を出さないと決めた。マイクは、入力欄に文字を入れるためだけに使う。

- アプリは HTTP と JSON で話す。つなぐ先は PC の中だけで待つサーバーで、外からは Tailscale Serve（HTTPS、自分の tailnet の中だけ）を通す。
- 返事は **long polling** で受ける。届く単位は文ごとなので、SSE にしても速くならない。1 文字ずつ出る見た目はアプリが作る。
- 認証は端末ごとのトークン。サーバーの画面に出る 8 桁の数字をアプリで打つと、1 回だけもらえる。
- つなぐ先の名前と IP は、このリポジトリに入れない（公開なので）。

## 契約（v1）

`/v1/pair` のほかは `Authorization: Bearer <token>` が要る。無い・違うときは 401。`Origin` の付いた要求（ブラウザのページから）は、どの道も 403 `origin`。

| 道 | 中身 | 返り |
|---|---|---|
| `POST /v1/pair` | `{code, deviceName}` | 200 `{token, deviceId}`／403 `wrong`（数字が違う）／429（数字が出ていない・期限切れ・5 回まちがえた）／409 `full`（8 台つないでいる） |
| `GET /v1/state` | — | `{state: 'ready'｜'busy'｜'starting'｜'sleeping', until?, activeTurnId?, pictures?, notices?, push?, pushReason?, apps?, doing?, room?}`。`pictures: true` のときだけ写真を受ける。`notices`・`push` は下の「通知」、`apps` は「道具」、`doing` は「用事」、`room` は「部屋を見る」 |
| `POST /v1/turns` | `{clientTurnId, text, picture?, action?, app?, can?}`（`text` は 2,000 文字まで） | 202 `{turnId}`／200（同じ `clientTurnId`）／409 `busy`／413／415 `no_pictures`／423 `sleeping`／503 `starting` |
| `GET /v1/turns/:id/events?after=n&shown=0` | n より後の事象。無ければ 8 秒まで待つ。`shown=0` はアプリが画面に出ていないとき（無ければ 1） | 200 `{events, next, done}`／404（分からない）／410（もう無い） |
| `POST /v1/turns/:id/cancel` | — | 202／200（もう終わっている） |

形が違うときは 400。`clientTurnId` は英数字と `_` `-` で 8〜64 文字、`deviceName` は 1〜40 文字。

`picture` は JPEG を base64 にしたもの（`data:` の頭は付けない、900,000 文字まで）で、1 つの文に 1 枚。写真だけなら `text` は空でよい。

`action` は画面の部品のボタンを押したとき（下の「画面の部品」）。`app` は道具から送ったとき、`can` はこのスマホが描ける・開けるもの（下の「道具」。古い PC は `can` を捨てる）。

事象は `{n, type, ...}`。`type` は次のどれか。

| type | 中身 | 意味 |
|---|---|---|
| `thinking` | — | 考え始めた（受けた直後に 1 回。長く考えるときは、一言の後にもう一度） |
| `text` | `text` | 返事の一部。届いた順につなげる |
| `silent` | — | 返事をしなかった |
| `forgotten` | `turnId`（`null` もある） | 示したターンと、この頼みの文を画面から消す |
| `ui` | `messages` | 画面の部品（A2UI）。`text` の後、`done` の前に来る |
| `app` | `op: 'new'｜'revise'｜'open'`, `name`, `id?`, `job?` | 頼まれた道具。`new`・`revise` は作る仕事（`job`）、`open` は開く道具（`id`）。足りないものは捨てる |
| `undo` | `id`, `label`, `expires` | しのが自分でしたことを取り消せる（R3。`can.undo` を言ったスマホだけ）。`text` の後、`done` の前。`id` が UUID でない・`label` が空なら捨てる |
| `hold` | `id`, `kind`, `title`, `lines`, `hash`, `expires` | 本人の「承認」がなければ実行できないことを、PC が承認待ちに置いた（R6。`can.hold` を言ったスマホだけ）。`text` の後、`done` の前。形が違うものは捨てる（`title`・`lines` は PC の固定の文で、hash の元なので手を入れずに持つ） |
| `queued` | `position` | PC が塞がっていて、この回は順番待ちに入った（J1。`can.jobs` を言ったスマホだけ。1 が次）。回の最初に来る。`position` が 1 以上の整数でないものは捨てる |
| `started` | — | 順番が来て、回が始まった（`queued` の後） |
| `done` | `reason: 'stop'｜'cancelled'｜'failed'` | 終わり |

### 画面の部品（A2UI、2026-12-15 に足した）

返事の下に、選ぶ・打つ・押すための小さな画面（surface）を出す。形は A2UI v1.0（agent_to_renderer）の basic catalog の一部。

- `ui` の `messages` は A2UI のメッセージの列で、順に当てる。どれも `"version": "1.0"` と次の 1 つを持つ: `createSurface {surfaceId, catalogId?, components?, dataModel?}`／`updateComponents {surfaceId, components}`（`id` ごとに入れ替え）／`updateDataModel {surfaceId, path?, value}`（`path` は JSON Pointer、無い・`/` なら全体。`value` が `null` ならその鍵を消す）／`deleteSurface {surfaceId}`。ほかの種類（`callRendererFunction` など）は無視する。
- 部品は平らな列 `{id, component, ...}` で、`root` から描く。子は `child`・`children`（`id` の列か、`{componentId, path}` で `path` の配列の項ごとに 1 つ）。
- 値は、そのままか、`{"@path": "/x"}`（`/` の無い道は、いま描いている項から）か、`{"@call": "formatString", "args": {"value": "… ${/x} …"}}`。関数は `formatString` だけで、ほかの `@call` は空として扱う。
- 描く部品: Text・Row・Column・List・Card・Divider・Tabs・Modal・Icon・Button・TextField・CheckBox・ChoicePicker・Slider・DateTimeInput。**Image・Video・AudioPlayer は描かない**（外の URL を読みに行くので）。知らない部品と知らない値は描かない。
- 入力は、その場で画面の `dataModel` に書く。送るのはボタンを押したときだけ。
- ボタンの `action: {event: {name, context?, userMessage?}}` を押すと、新しいターンを送る: `{clientTurnId, text, action: {name, surfaceId, sourceComponentId, timestamp, context}}`。`context` は今の `dataModel` で読んだ値。`text` は `userMessage`、無ければボタンの字、それも無ければ `name`（画面に自分の言葉として出し、PC も残す）。`action` は JSON で 4,000 文字まで、`text` は空にしない、写真は付けない。古い PC は 400 で断る（「送れなかった」と同じ）。`functionCall` は何もしない。
- 画面の部品はアプリのメモリーにだけある。PC は残さず、`/v1/history` にも出ない。作ったターンの返事の下に出し、後のターンの更新はその場で変える。20 個まで（古いものから消す）。ターンを忘れると、その部品も消す。
- 大きすぎる `ui`（メッセージ 50 個より多い、部品 300 個より多い）は丸ごと無視する。

### 画面の拡張 shino-1（2026-12-16 に足した）

`createSurface` の `catalogId` が `urn:shinochan:a2ui:catalog:shino-1` の画面だけ、次が効く（ほかの画面では今までどおり何もしない）。このアプリは `can.ui: 'shino-1'` を言う。

- **関数**（`@call`、どれも純粋な計算）: `formatString`・`formatNumber {value, decimals?, grouping?}`・`formatDate {value, style: 'date'｜'time'｜'datetime'}`（スマホの時刻で「12月17日(木) 15:00」、年は出さない）・`add`・`sub`・`mul`・`div`・`mod`・`min`・`max`（`{a, b}` か `{values: [...]}`）・`abs`・`round {value, digits?}`・`sum`・`avg`・`count`（`{list, field?, equals?}`）・`eq`・`ne`・`lt`・`le`・`gt`・`ge`・`and`・`or`（`{a, b}` か `{values}`）・`not {value}`・`if {cond, then, else}`・`length {value}`。数字の文字は数として読む。0 で割る・数でない・有限でない（大きすぎる）ものは空。1 つの値に関数と `@path` は 64 個まで、1 回描くのに 10,000 手まで、リストは 1,000 項まで。
- **ボタンの `functionCall`**: `set {path, value}`・`setMany {items: [{path, value}]}`（8 個まで）は、その場で画面の `dataModel` に書くだけ（PC には送らない。全部を計算してから書く）。`remind {text, at}` は下のリマインド。
- **Chart** `{kind: 'bar'｜'line'｜'pie', items: [{label, value}], unit?, max?}`: 200 項まで。SVG で描く。**Timer** `{mode: 'countdown'｜'stopwatch', seconds, label?}`: 押して始める・止める。アプリが画面に出ている間だけ進む。
- **リマインドのボタン**: 押すと、スマホ自身が「リマインダーを追加しますか？」と、日時（スマホの時刻。今年でなければ年も）と『文』を出して聞く。「追加」は 0.7 秒押せない。聞くのは 10 秒に 1 回・1 分に 3 回まで。文は 1 行で 100 文字まで（改行・制御文字・向きを変える文字があれば聞かない）。決まりはページの `remindText` とホストの `RemindRules.invalid` で同じ: 両端の空白（JavaScript の `trim` のもの、U+3000 も）は落とし（ホストは落としていない文を断る）、中の空白はそのまま。日時は時差付き（`DateTimeInput` の値ならスマホの時差を付ける）、過ぎた時刻は聞かない。「追加」なら `POST /v1/reminders`（つながらなければ同じ `requestId` でもう 1 回）。スマホが聞けないとき（自前のアプリでないとき）、ボタンは押せない。

| 道 | 中身 | 返り |
|---|---|---|
| `POST /v1/reminders` | `{requestId: UUID, text, at, from: {surface}}` | 201 `{at}`／400（知らない画面も）／409 `past`／429 `limit`／503 `keeper`／404 `no_route`。眠っている間もターンの途中も答える。同じ `requestId` は 1 つしか作らない |

### 道具（ミニアプリ、2026-12-16 に足した）

しのに「〜する道具を作って」と頼むと、PC が 1 枚の HTML（64 KiB まで、外の資源なし）を作って PC に置く。スマホは**閉じた WebView** で開く。記憶が off の間は使えない。

**このスマホができること（`can`）**: ターンの本文に `can: {ui: 'shino-1', apps: 1, sends: 1, trust: 1}`（WebView が開けないスマホは `apps` を、確認画面の無いホストは `sends` と `trust` を言わない。`sends` は下の「送る前の確認」、`trust` は「信頼画面」）。PC は端末ごとに最後の `can` をメモリーにだけ持つので、`GET /v1/notices` と `GET /v1/state` の頭にも `X-Shino-Can: ui=shino-1;apps=1;sends=1;trust=1` を付ける。`apps` を言っていない端末には、PC は `app` のお知らせを一覧・未読の数・FCM から除く。

| 道 | 中身 | 返り |
|---|---|---|
| `GET /v1/apps` | — | 200 `{apps: [{id, name, summary, version, previous, at, opened, bytes, kvBytes}], job}`（最後に開いた順。`job` は今の仕事か 24 時間以内の最後のもの）／404 `no_route`（道具が off・古い PC）／404 `no_memory` |
| `GET /v1/apps/{id}?v=` | `v` 無しは今の版 | 200 `{id, name, version, html, sha256}`／404 `unknown` |
| `DELETE /v1/apps/{id}` | — | 200 `{}`（7 日間ごみ箱に入る。下の「道具箱のごみ箱」）／404 |
| `POST /v1/apps/{id}/previous` | — | 200 道具（今の版と前の版を入れ替える）／404／409 `no_previous` |
| `GET /v1/apps/{id}/kv` | — | 200 `{kv: {…}, bytes}` |
| `PUT /v1/apps/{id}/kv` | `{set: {鍵: 値}}`（`null` で消す。本文 32 KiB まで） | 200 `{bytes}`／413 `too_large`（上限を超える束は 1 つも書かない） |
| `GET /v1/apps/jobs/{job}` | — | 200 `{job, op, name, id, state: 'writing'｜'done'｜'failed', why?, at, turnId}`／404 |
| `POST /v1/apps/jobs/{job}/cancel` | — | 200 `{}`（終わっていても） |

- `id` は `a_` と英小文字・数字 8 字。道具箱・保存は眠っている間もターンの途中も答える。道具から送るターン（`app` 付き）は普段のターンと同じ（眠っていれば 423、途中なら 409）。
- `/v1/state` の `apps: {writing}` は、PC に道具があって記憶が開いているときだけ。あれば、メニューに「道具箱」を出す。
- お知らせの `kind: 'app'`（`appId?`・`job?` 付き）、合図の `k: 'app'`。チャンネル「しのの道具」。会話では札「道具」、押すと道具箱。
- `app` の事象は、返事の下に札を出す: 作っている（［やめる］）・できた（［開く］）・作れなかった（わけ）・開く道具（［開く］）。仕事は 4 秒ごとに `jobs/{job}` で見る（お知らせが来たときはすぐ）。［やめる］は「作るのをやめますか？ここまでの分の費用は戻りません」と聞いてから（道具箱の仕事の行も同じ）。仕事を見る道が `none`・`no_memory` を返したら（道具が off になった・記憶が閉じた）、札は「作っています」のままにせず「PC の側で道具が使えなくなったので、どうなったか分かりません」と出す。

**開き方**: ページは `ShinoApps.open(id, theme)` を呼ぶだけ。HTML と保存の値は、ホスト（Kotlin）が自分で PC から取る。**端末トークンは WebView に入らない。** 64 KiB はページの橋を通らない。取っている間は、道具箱の行と札に「開いています…」と［やめる］（`ShinoApps.cancelOpen()`。答えは `cancelled`）。道具箱を離れたときもやめ、やめた後に届いた答えは開かずに捨てる。行の中のボタンを押しても、行そのものは開かない。

**閉じた WebView**（`android/.../AppView.kt`）: JavaScript だけ on。`blockNetworkLoads`、すべての要求に空の 403（`data:` と `blob:` だけは WebView が自分で作るので止めない: CSP が許す `data:`／`blob:` の画像・音・字形が 403 で消えないように。器が使うのは CSP の `img-src`・`media-src` の `blob:` だけで、`blob:` の HTML などは CSP と sandbox が止める）、移動は断る（`shouldOverrideUrlLoading` が通すのは、主の枠でない枠の `about:srcdoc`・`about:blank` だけ）、ファイル・content・DOM storage・database・位置・新しい窓・ダウンロードなし、cookie なし、許し（カメラ・マイク・位置・ファイル選び）は断る、alert・confirm・prompt は出さない、`addJavascriptInterface` は使わない。renderer が落ちたら閉じて「この道具は止まりました」（アプリは落ちない）。WebView（Chromium）の版が 110 より古いスマホでは開かない。上に WebView の外の帯「しのの道具: <名前>」と × を常に出す。戻るで閉じる。キーボードの分だけ下を空ける。開いている間、下のページ（`LynxView`）は読み上げから隠す（`IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS`、閉じたら戻す）。

**器**（`android/app/src/main/assets/app-shell.html`、APK に入った固定のもの）: `https://shino-app.invalid/` として読み、道具を `<iframe sandbox="allow-scripts" srcdoc>` に入れる（不透明な origin: 保存・cookie なし、器にも触れない）。起動の値は `JSON.parse("…")` の文字列で埋める（`<`・U+2028・U+2029 は逃がす）。頭に `x-dns-prefetch-control: off`、CSP `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'`、色の変数（`--shino-bg`・`--shino-fg`・`--shino-accent`・`--shino-muted`・`--shino-card`・`--shino-line`、`color-scheme`）、前置きの script（橋と、`fetch`・`XMLHttpRequest`・`WebSocket`・`RTCPeerConnection` などを消す。入れ子の枠で取り戻せるので、守りは CSP とホストのほう）。

**橋**（道具から見えるもの）:

| | |
|---|---|
| `shino.ready` | Promise。ページを読み終えたら `{theme, appId, version, name}` |
| `shino.kv.get(k)`・`shino.kv.keys()` | 開いたときの保存の写しから、すぐ返す（無ければ `null`） |
| `shino.kv.set(k, v)` | JSON にできる値（`null` で消す）。写しはすぐ変わり（続けて書いた最初の 1 つはすぐ、残りは 0.1 秒まとめ、鍵ごとに最後の値を 1 つの電文 `{op:'set', set:{鍵: JSON の文字列｜null}}` で送る。電文が 60,000 字・64 鍵を超えるなら分ける。閉じる前に待っている分を送る: `shino.close()` は送ってから閉じ、× と戻るではホストが器に `flush` を頼み、`flushed` か 150 ms を待ってから閉じる。renderer が落ちたときは待てないので、最初の 1 つをすぐ送ることで失う分を小さくする。器に `'limit'` で断られたらもう一度送る。ホストに `'too_large'`・`'invalid'` で断られたら、その鍵は後から書いたものが無ければ PC にある値へ戻す。`'lost'`・`'removed'` などでは写しに残す（PC に届いたかもしれない）。ホストの写しは PC が書いたものに合わせる: PUT の本文ごとに答え、書けなかった本文の鍵は PC にある値へ戻す）、Promise は PC に書けたら `true`、断られたら `'invalid'`・`'too_large'` などで reject。鍵 `^[A-Za-z0-9_.-]{1,64}$`（`__proto__` は断る）、値 16 KiB・64 鍵・道具ごと 256 KiB |
| `localStorage` | 同じ保存（鍵は `ls.` と base64url。64 字を超える鍵は QuotaExceededError）。`Object.keys`・`in`・`getOwnPropertyDescriptor` でも鍵が見える |
| `shino.send(text, data?)` | Promise。しのに 1 ターン送る。**WebView へのタッチから 5 秒以内**（ホストがタッチの時刻を持つ）、`text` 200 字・`data` JSON 3,000 字まで、道具ごと 10 秒に 1 回、全体で 1 時間に 20 回。断りは `'no_touch'`・`'busy'`・`'sleeping'`・`'limit'`・`'invalid'`・`'lost'`。答えが来ないまま閉じた・15 秒たった送りは、送ったものとして数える（PC に届いたかもしれないので） |
| `shino.close()` | 閉じる |

送った文は PC の `appLine` と同じ順で整える: 対の無い surrogate を消し、制御文字・幅の無い文字・向きを変える文字を空白に、全角の［］を [ ] にし、`[[…]]`・`[[`・`]]`・`[…操 作]`（間の空白も）・PC の覚え書き `[画面から…]`・`[道具…]` を消し、空白（JavaScript の `\s`、U+3000 も）を 1 つにして 1 行に。PC も同じことをするので、本当の門は PC。会話には「<名前>から: <文>」と出る。帯の名前の下にも「<名前>から: <文>」を 5 秒出す。

**電文**（器 ⇄ ホスト、`createWebMessageChannel` の port、JSON の文字列）: ホストは器を読み終えたら port を 1 つだけ渡し（`postWebMessage`、合図 `shino-port`）、器はその後の port を受けない。ホスト→器 `{t:'init', html, kv, theme, appId, version, name}`（最初の 1 つ。道具の id はホストが開いたもの）・`{t:'flush'}`（閉じる前）、器→ホスト `{t:'kv', id, set}`（鍵はいくつでも）・`{t:'send', id, text, data?}`・`{t:'close'}`・`{t:'flushed'}`、ホスト→器 `{t:'re', id, ok, v?}`。道具→器は `{ch:'shino', id, op: 'set'｜'send'｜'close', …}`（`set` は `{鍵: JSON の文字列｜null}`、1〜64 鍵）（器は `event.source` が道具の枠のものだけ受ける）。器とホストは、知らないもの・64 KiB を超えるもの（`init` のほか）を捨て、上限を両方で数える。器は道具からの電文を token bucket（一気に 50、毎秒 50）で通し、超えたものは `'limit'` で断って捨てる。閉じるための電文（`close`・`flushed`・閉じる前の保存 `{op:'set', last: true}`）は、bucket が空でも、道具の間ずっとで 32 までは通す。閉じる前の保存には、送って答えがまだのものも入れ直す（後から `'limit'` で断られても送り直せないので）。どの 1 秒にも通るのは 100（と閉じるための 32）まで。ホストは器からの電文が 1 秒に 150 を超えたら（器を通らない何か）道具を閉じる（`shinoAppClosed` の `flood`、会話に「この道具は電文が多すぎたので閉じました」）。保存の大きさは、ホストも器の `JSON.stringify` と同じ書き方で数える（Android の org.json は `/` を `\/` と書き、数の書き方も違うので、その文字列では数えない）。合計は書くたびに差分で持つ。保存はホストが 0.5 秒まとめ、32 KiB を超えない束に分けて `PUT` する。

### 送る前の確認（2026-12-17 に足した）

しのがメールを送るのは、**このスマホの確認画面で本人が「送信」を押したときだけ**。PC は下書きから送る中身を決めて保留にし（メモリーにだけ、30 分）、スマホに知らせる。

- `can.sends: 1`（`X-Shino-Can` では `sends=1`）。言うのは、確認画面のあるホスト（自前の Android アプリ 0.5.0 から）だけ。0.6.0 からは `trust: 1` も言う（下の「信頼画面」）。言っていない端末には、PC は保留を作らず、`sends` のお知らせも `/v1/state` の `sends` も出さない。
- `/v1/state` の `sends: {waiting: n}`。n が 1 以上なら、会話の画面（ホーム）の入力欄の上に「送る前の確認 n 件」と［確かめる］。
- お知らせ `kind: 'send'`（`sendId?` 付き。無い・`null` ならお知らせの id が保留の id。id でない値なら、タップは会話を開く）、合図 `k: 'send'`、本文は「送る前の確認: <件名>」。チャンネル「送る前の確認」。通知をタップすると確認画面が開く（0.6.0 からは信頼画面。お知らせの `trust: {kind: 'send', id}` があればその id）。会話では札「送る前の確認」、押すと一覧。

| 道 | 中身 | 返り |
|---|---|---|
| `GET /v1/sends` | — | 200 `{sends: [{id, subject, to: [{name, address}], cc, bcc, state, expiresAt}]}`（`state` は `waiting`・`sending`（POST を受けて送っている間。PC が POST の時点で一度に変える）・`sent`・`failed`・`unknown`・`cancelled`・`expired`。待っているものと、24 時間以内に終わったもの） |
| `GET /v1/sends/{id}` | — | 200 `{id, canonical, hash, state, expiresAt}`／404 `no_send` |
| `POST /v1/sends/{id}` | ヘッダ `X-Shino-Surface: confirm`、`{hash, requestId}`（UUID） | 200 `{state: 'sent'｜'failed'｜'unknown'}`／400 `bad_request`（ヘッダ無しも）／404 `no_send`／409 `{why: 'not_waiting'｜'unknown'}`／412 `hash_mismatch`／429 `day_limit`。同じ `requestId` の二度目は一度目と同じ答え |
| `DELETE /v1/sends/{id}` | — | 200 `{state: 'cancelled'}`／404／409 `not_waiting` |

- `canonical` は PC が一度だけ作った JSON の文字列 `{to, cc, bcc, subject, body, inReplyTo, references, threadId, htmlDropped, replyOf?}`（宛先は `{name, address}`、IDN のドメインは punycode のまま。`replyOf: {subject, from}` は返す元のメール）。`hash` はその UTF-8 のバイト列の sha256（小文字の 16 進）。**スマホは受けた文字列のバイトにそのまま hash をかけ、合わなければ何も表示しない**（読んでから書き直したものにはかけない）。合えば読んで表示する。次のものも表示しない: 宛先・表示名・件名に Cc・Cf・Zl・Zp の文字（件名の U+200D は除く）があるもの、アドレスが ASCII の素の addr-spec（`@` は 1 つ、前は dot-atom、後はホスト名）でないもの（`,;<>"()`・空白・引用は全部断る）、表示名に `<` `>` `@`（全角の `＜` `＞` `＠` と `﹫` も）があるもの、`state` が無い・知らないもの、形の違うもの。
- **確認画面**（`android/.../SendActivity.kt`。0.6.x では、信頼画面を出せないときの代わりだけに残し、0.7.0 で外す）は Android の部品で描く。ページ（Lynx）でも WebView でもない。宛先・Cc・Bcc は名前とアドレスを別の行に（アドレスは常に左から右）、件名、本文の全部（スクロール）、`replyOf` があれば「返信: <件名>（<from>）」、返信（`inReplyTo` があるとき。`threadId` だけでは返信としない。0.6.0 で直した）なら「返信です」、`htmlDropped` なら「HTML の飾りは落として送ります」。`sending` なら「送っています」とだけ出し、［送る］は出さず、2 秒ごとに 1 分まで読み直す（答えが無ければ「送っているところでした。結果は一覧で見てください」）。［送る］は中身が出てから、また画面が前に戻るたびに 0.7 秒押せない。Android 12 からは他のアプリの重ねた窓を隠し（`HIDE_OVERLAY_WINDOWS`）、どの版でも上に窓が重なったタップ（一部でも）は受けず、「上に別のアプリの窓があるので押せません」と出す。画面は写せない（`FLAG_SECURE`）。［送る］は `POST`、`requestId` はメールごとに 1 つ（アプリが動いている間。通知からでも一覧からでも同じもの）。答えが無ければ「もう一度送る」で同じものを送り、その後の 409 は読み直して本当の状態を出す。［やめる］は `DELETE`。やめるに答えが無ければ「もう一度やめる」だけを出し、送り直しは勧めない。答えは「送りました」「送れませんでした」「送れたか分かりません。Gmail の送信済みを見てください」、断り（404・409・412・429）にもそれぞれの文。
- **ページ（Lynx）が使うのは `GET /v1/sends` の一覧だけ。** 信頼画面でも、ページは値を読まない（ホストが取った値を描くだけ）。 中身を読む・送る・やめるのは確認画面だけで、`X-Shino-Surface` を付けるのも確認画面だけ（`Sends.kt`）。道具（ミニアプリ）の器と橋、画面の部品（A2UI・shino-1）から `/v1/sends` への道は無い（ホストが道具のために聞くのは `/v1/apps/{id}` と `/kv` だけ）。どちらも、ソースを調べる試験にしてある（`SendsTest.kt`・`sends.test.tsx`）。印は偽れるので、守りの本体は「道が無い」こと。

### 信頼画面（0.6.0、2026-12-18 に足した）

送る前の確認を、ページ（Lynx）の画面の部品の描き方で、全画面の `/confirm/{kind}/{id}` に描く。**値はホストだけが取り、ページは描くだけ。** 会話の画面の部品（A2UI）のデータ・関数・テンプレート・メッセージからは届かない。いまの kind は `send` だけ。

| 道 | 中身 | 返り |
|---|---|---|
| `GET /v1/trust/{kind}/{id}` | — | 200 `{v: 1, kind, id, canonical, hash, state, expiresAt, now, note}`／404 `no_kind`・`no_send`・`no_route`（信頼画面の道の無い古い PC）／503 `starting` |

- `kind` は `[a-z]{1,16}`、`id` は `/v1/sends/{id}` と同じ。GET だけ（ほかの method は 404 `no_route`）。`canonical`・`hash`・`state`・`expiresAt` は `GET /v1/sends/{id}` と同じ。`now` は PC の時刻（残りの分は PC の時計で数える）。`note` は `null` か、しのの書き添え（下）。
- ホスト（`TrustHost.kt`）は取って、`hash` を確かめ（`SendRules`、合わなければ何も出さない）、kind の表（`Trust.kt` の `TrustTable`）の順に枠（slot）の行を作り、ページへ `{t: 'show', ticket, kind, id, slots, note, state, waiting}` を送る。ページは表に無い枠・順の違う枠・文字列でない行を捨て、見出しと枠の形は表のものにする。値の行は段落ごとに U+2066…U+2069 で囲み、切らない（本文は枠の中でスクロール）。
- 枠（`send`）: 宛先・Cc・Bcc・件名・本文・返信元・返信・HTML・状態・期限。宛先が無ければ「（なし）」、件名が無ければ「（件名なし）」、期限は「あと N 分」（切り上げ）。返信は `inReplyTo` のあるときだけ。
- ボタンは表の決まった文と位置: 左に［キャンセル］、右に［送信］。出すのは `state` が `waiting` の間だけ。［送信］は中身を描いた後と、画面が前に戻る・窓に focus が戻るたびに 0.7 秒押せない（ホストが `armed` を送るまで）。
- 開くたびにホストが 1 回きりの ticket を作る。ページがホストに頼めるのは `act(ticket, action)` だけで、古い ticket は `stale`。`requestId` は ticket ではなくメールごとに 1 つ（`SendRequests`、確認画面と同じ）。答えが無ければ［再送信］で同じものを送り、やめるに答えが無ければ［キャンセルを再試行］だけを出す。答えの無かった送信の後の 409 は読み直して本当の状態を出し、503 `starting` は答えが無かったのと同じに扱う（前の送信が届いたかもしれないので、［再送信］を残して読み直す）。`sending` の間は 2 秒ごとに 1 分まで読み直し、15 秒ごとに読み直して期限を数える。読み直して `hash` が変わったら画面を閉じる。
- 出している間: `FLAG_SECURE`、Android 12 から `setHideOverlayWindows`、上に窓が重なったタップ（一部でも）は受けない。道具の overlay は閉じ、開けない（`blocked`）。`/confirm` には引き出し・ほかの overlay を描かない。会話の画面は枠・信頼の部品（`Slot`・`TrustNote`・`TrustActions`、`trusted`・`slot` の印の付いた部品）を描かない。
- **しのの書き添え**（`note`）は「しのの書き添え（確かめていない）」の点線の枠に、値の枠の上に出す。PC と同じ決まり（80 code point まで、1 行、見えない文字・記号・絵文字・ASCII でない Latin の文字を断り、「確認済み」「安全」などの語を断る）をスマホでもかけ、通らなければ出さない。決まりと見本は PC の `phone-trust-v1.json`（`src/__tests__/fixtures/`、PC のものをそのまま写す）。
- 404 `no_route`、またはページが 8 秒のうちに受ける用意をしなかったときだけ、確認画面（`SendActivity`）を開く。hash が合わない・読めない・断られたときは開かない。
- 通知は書き出さない activity を通して開く。別のアプリが信頼画面を開くことはできない。
- 決まりの試験: `TrustTest.kt`・`TrustMachineTest.kt`・`SendsTest.kt`（JVM）、`trust.test.tsx`（ページ）。文も PC の表と同じで、試験で比べる。どちらも `phone-trust-v1.json` の全部の見本（枠の行・書き添え・答え・80/81 code point）を通す。

### 取り消し（R3、2026-12-20 に足した）

しのが本人に聞かずにしたこと（リマインドの登録・消す・変える、メールの見張り、ファイルの削除・上書き、道具を消す、作業部屋の仕事）のうち、取り消せるものを、PC が 1 件ずつ**記録**にする。記録の形と道の正は PC 側の `docs/system/20-phone.md` §9。

- `can.undo: 1`（`X-Shino-Can` では `undo=1`）。言うのは、ホストが `ShinoUndo` を持つとき（`undoHost.available`）だけ。言ったスマホには、返事の `undo` の事象（`{id, label, expires}`）と、本人がいない間の回のお知らせの `undo`（申し出の配列、20 件まで）が付く。言わないスマホには PC が自分の取り消しカードを出す。
- 返事の下に、PC の `label`（固定の文）と、その終わりの字（取り消す／戻す／止める）のボタンを出す。押すと「実行中…」、成ったら PC の `line` がその場所に出て、もう押せない。期限（`expires`）の過ぎた記録には何も出さない。お知らせの `undo` は、そのお知らせの本文の下に同じように出す（同じ記録は 1 度だけ）。
- 一覧は設定の「取り消せること」。`GET /v1/undos?limit&before` を、新しい順に 50 件ずつ。
- **押す道はホストだけ。** `POST /v1/undos/{id}` は `X-Shino-Surface: confirm` と `{}` が要り、その印を付けるのは `android/.../Sends.kt` の `SendDoor`（送る確認と同じ戸口）だけ。ページ（Lynx）は `ShinoUndo.press(id)` で記録の id を言い、PC の状態コードと本文を受け取って読む（`readUndoAnswer`）。ページにも道具にも、印を付けて PC に送る道は無い（試験でソースを調べる）。
- 押した結果の言葉は原因ごとに 1 つ: 200 は PC の `line`／409 `gone` は `line`＋HTTP 409（もう押せない）／502 `failed` は `line`＋HTTP 502（また押せる）／404 `unknown`（もう押せない）／400・404 `no_route`・503 `starting`・401・通信失敗はそれぞれの HTTP コード（または通信エラーの原因）。

### 費用と暴走止め（R4、2026-12-20 に足した）

費用の数字と、暴走止めの「今日は続ける」。形と道の正は PC 側の `docs/system/20-phone.md` §10。ドル（Claude の credit、月 95）と円（アプリの枠、月 1,000）は**別の枠で、足さない**。

- `can.cost: 1`（`X-Shino-Can` では `cost=1`）。言うのは、ホストが `ShinoCost` を持つとき（`costHost.available`）だけ。言ったスマホには、暴走止めのお知らせに `costStop`（`{day, unattended, line, action: {id: 'continue_today', label}}`）が付く。言わないスマホは同じお知らせの `text` だけを見る（ボタンは出ない）。費用画面の道はこのフラグが無くても使える。
- 費用画面（設定の「今月の利用額」の 2 行から開く）: `GET /v1/usage/detail`。ドルと円を別のブロックに、今日・今月（と上限）・残り、種類別（額と回数。種類の記号を `owner`＝本人、`plan`＝時刻の頼み、`watch`＝見張り、`room`＝作業部屋、`app`＝ミニアプリ、`picture`＝写真、`reminder`＝リマインド、`voice_think`＝声（考える）、`voice_clerk`＝声（係）、`night`＝夜の整理、`front`＝前の席、`other`＝その他と読み、知らない記号は PC の `label`）、見張りと時刻の頼みの名前別（ドルの側だけ。名前は画面にだけ出して保存しない。開けなかった名前は「名前を開けませんでした」）、30 日の棒（今日は濃い色）、暴走止め（今日の本人のいない仕事の合計と線、止めているか）。作業部屋（`estimate: true`）は「（見込み）」を付ける。404（古い PC）は `GET /v1/usage` の今月 2 行に戻る。
- 「検索」欄: `GET /v1/usage/searches`（`{v: 1, searches: [{at, kind, label, query}]}`、新しいものが先、最大 200 件、7 日）。`detail` には入れず、費用画面が別に呼ぶ（モデルは通らない。ただの GET で `X-Shino-Surface` は要らない）。行は検索語（1 行・200 字まで）と、「日時・`label`（PC の固定の日本語。本人の回・写真・画面のボタン・ミニアプリ・時刻の頼み・見張り・その他）」。0 件は「ありません」。404（古い PC）・読めない・失敗のときは欄ごと出さない。検索語は保存しない（画面にだけ出す）。
- お知らせの `costStop` は、そのお知らせの本文の下に「`$5.12 / $5.00`」と［今日は続ける］のカードを出す。費用画面も、止めているとき同じボタンを出す。
- **押す道はホストだけ。** `POST /v1/usage/continue-today` は `X-Shino-Surface: confirm` と `{requestId}` が要り、印を付けるのは `android/.../Sends.kt` の `SendDoor.continueToday`（送る確認・取り消しと同じ戸口）だけ。ページは `ShinoCost.press(requestId)` で押しごとの UUID を言い、状態コードと本文を読む（`readCostAnswer`）。`requestId` は押すたびに新しく作り、**押しが成らなかった間（通信失敗・500・503）は同じものを使い回す**（PC は同じ `requestId` で線を 1 度しか上げない）。
- 結果の言葉は原因ごとに 1 つ: 200 は「今日の線を $10.00 にしました」／409 `not_stopped` は「もう止まっていません（HTTP 409 not_stopped）」（もう押せない）／500 `failed`・503 `starting`・404 `no_route`・400・401・通信失敗はそれぞれの HTTP コード（または通信エラーの原因）で、また押せる。

### 承認待ち（R6、2026-12-20 に足した）

戻せないこと（リマインドを完全に忘れる、道具のごみ箱を空にする、作業部屋を動かす、ほかの人が入っている予定を変える・消す）を、しのが頼んだとき、PC はその場で実行せず**承認待ち**に置く（24 時間、件数の上限なし）。本人が［承認］を押すと、PC が**モデルを使わずに**実行する。形と道の正は PC 側の `docs/system/20-phone.md` §11。今までの 2 分の確かめのカード（`approve=1`、`GET /v1/trust/approve/{id}`、信頼画面の `approve`）は、古い PC のために残す。

- `can.hold: 1`（`X-Shino-Can` では `hold=1`）。言うのは、ホストが `ShinoHold` を持つとき（`holdHost.available`）だけ。言ったスマホには、返事の `hold` の事象（`{id, kind, title, lines, hash, expires}`）と、本人がいない間の回のお知らせの `holds`（20 件まで）が付く。言わないスマホは、PC が古いアプリとして断る。
- 返事の下（お知らせなら本文の下）に、PC の `title` と `lines` をそのまま出し、［承認］［やめる］を付ける。同じ `kind` が 2 件以上あれば 1 枚にまとめ、［N 件をすべて承認］［すべてやめる］を足す。押すと「実行中…」、答えが来たらその場所に PC の `line` が出て、もう押せない。期限（`expires`）の過ぎたものには何も出さない。書き添えは付けない（出すのは PC の文だけ）。
- 一覧は設定の「承認待ち」（待っている件数を右に出す）。`GET /v1/holds?limit&before` を新しい順に 50 件ずつ。これを開くと、PC はこの端末の `hold=1` を覚える（ヘッダーを付けて聞く）。
- **hash はスマホが、見せている文から自分で計算する。** `sha256(JSON.stringify({kind, title, lines}))` の UTF-8 の 16 進（小文字）。PrimJS に crypto が無いので `src/door/sha256.ts` の自前の実装（`node:crypto` と突き合わせる試験）。答えにはこの hash を載せ、PC が持つものと違えば 412 になり何も実行しない。
- **答える道はホストだけ。** `POST /v1/holds/{id}`（`{answer: 'yes'|'no', hash}`）と `POST /v1/holds/batch`（`{answer, items: [{id, hash}]}`、1〜100 件）は `X-Shino-Surface: confirm` が要り、印を付けるのは `android/.../Sends.kt` の `SendDoor.hold` / `holdBatch`（送る確認・取り消し・今日は続けると同じ戸口）だけ。ページは `ShinoHold.answer(id, answer, hash)` と `ShinoHold.batch(answer, items)` で頼み、状態コードと本文を読む（`readHoldAnswer`・`readHoldBatch`）。ページにも道具にも、印を付けて PC に送る道は無い（試験でソースを調べる）。
- 結果の言葉は原因ごとに 1 つ: 200 `done`・`declined` は PC の `line`／410 `gone` は `line`＋HTTP 410（期限切れ・対象なし。もう押せない）／412 `hash` は `line`＋HTTP 412（実行していない。一覧を取り直し、PC が今持つ文に入れ替えてもう一度押せる）／409 `refused` は `line`＋HTTP 409（今は動かせない。また押せる）／502 `failed` は `line`＋HTTP 502（また押せる）／404 `no_route`・503 `starting`・400・401・通信失敗はそれぞれの HTTP コード（または通信エラーの原因）。バッチは 1 件ずつの結果（`results`）を、それぞれの場所に出す。
- 取り消しの種類（§9.1、メールの整理・予定の変更・見張りの取り消し、など）は、`undo` の事象・お知らせ・一覧に `label` と `expires` だけで載るので、アプリは種類を知らなくても取り消せる。承認して実行したものの記録もここに載る。

### 仕事（J1、2026-12-20 に足した）

しのの回は PC の側で「仕事」になる。1 段ごとに保存され、止まっても同じ仕事を次の段から続けられる。塞がっているときは、受け付けて順番に回す。形と道の正は PC 側の `docs/system/20-phone.md` §12。

- `can.jobs: 1`（`X-Shino-Can` では `jobs=1`）。言うのは、ホストが `ShinoJob` を持つとき（`jobHost.available`）だけ。言ったスマホは、PC が塞がっているときの回が 202 で受け付けられ、出来事が `queued{position}` で始まり、順番が来ると `started` が続く。言わないスマホ（ホストがモジュールを持たない・Lynx Explorer）は、今までどおり 409 `busy`。
- 会話: 順番待ちの回は、返事の場所に「順番待ち（N 番目）」を出し、`started`（または最初の文）で消す。PC が `busy` のときも、`jobs=1` ならメッセージを送れる（出番を待つ）。止めるボタンは待っている回にも効く（`POST /v1/turns/{id}/cancel`。始まる前に `done`（`cancelled`））。
- 一覧は設定の「仕事」（動いている・順番待ち・続けられるものの件数を右に出す）。`GET /v1/jobs` を新しい順に 50 件（`can` のヘッダーを付けて聞く）。各仕事は PC の `title`・状態・原因・使った額と予算（`$使った / $予算・N 段`）を出す。状態は 順番待ち（`queued`）・実行中（`running`）・一時停止（`paused`）・中断（`interrupted`）・完了（`done`）・失敗（`failed`）。原因（`why`）は短い技術語（金額の上限・エラー・手動で停止・再起動・2 時間経過・写真の回・段数の上限・時間で区切り・会話に譲った）で、`detail`（`HTTP 529`、`タイムアウト`）があれば括弧で添える。動いている・順番待ちの仕事がある間は、画面を開いている間 5 秒ごとに取り直す。
- ボタンは PC が言う `canStop`（［止める］）と `canContinue`（［続ける］）に従う。お金で止まった仕事（`addUsd`）の［続ける］には、「続けると $2.00 加わります」の 1 行だけ付ける（使う額が増えるため）。ほかの書き添えは付けない。
- お知らせ（回の結果・中断）は返事のお知らせのまま。お知らせには仕事の番号が載らないので、お知らせを取り直すたびに仕事の一覧も取り直し、最新の返事のお知らせの下に、［続ける］を出せる仕事（`canContinue`）のカードを出す。
- **押す道はホストだけ。** `POST /v1/jobs/{id}/stop`・`/continue`（本文 `{}`）は `X-Shino-Surface: confirm` が要り、印を付けるのは `android/.../Sends.kt` の `SendDoor.job`（送る確認・取り消しと同じ戸口）だけ。ページは `ShinoJob.press(id, 'stop'|'continue')` で頼み、状態コードと本文を読む（`readJobAnswer`）。同じ押下を繰り返しても、PC は同じ答えを返す。
- 結果の言葉は原因ごとに 1 つ: 200 は状態を直す（続けるは順番待ち、止めるは一時停止）／409 `not_stoppable`「止められません（HTTP 409 not_stoppable、完了）」・409 `not_continuable`「続けられません（…）」・409 `not_resumable`「続きの段がありません（…）」・404 `no_job`「仕事が見つかりません（HTTP 404 no_job）」は、そのあと一覧を取り直す／404 `no_route`（一覧は「PC 側で仕事の機能が無効です（HTTP 404 no_route）」）・503 `starting`・400・401・通信失敗はそれぞれの HTTP コード（または通信エラーの原因）。

### 用事（しのの用事、2026-12-24 に足した）

しのが自分で進めている用事の一覧・1 件の中身・操作。画面はメニューの「しのの用事」と、その下の「用事」。

- `can.self: 1`（`X-Shino-Can` では `self=1`）。このアプリはいつも言う（ホストのモジュールは要らない）。言ったスマホにだけ、PC は下の道と `/v1/state` の `doing` を出す。
- `GET /v1/state` の `doing?: {id, title, since}`（`since` は ISO 8601）。状態がほかは「オンライン」のときだけ、名前の下に「<title>を進めています」を 1 行（はみ出しは …）で出す。押すとその用事が開く。
- `id` は英数字と `_`・`-` の 64 字まで。

| 道 | 中身 | 返り |
|---|---|---|
| `GET /v1/threads` | — | 200 `{self: {enabled, paused?: 'month'｜'day', limitUsd}, threads: [{id, title, state: 'open'｜'waiting'｜'done'｜'dropped', doing, stopped, nextAt?, waitFor?, updatedAt, results, unread}]}` |
| `GET /v1/threads/{id}` | — | 200 一覧の 1 件と同じ欄 + `{want, next?, from: [{at, text}], log: [{at, label, summary, outcome: 'started'｜'ok'｜'error'｜'denied'｜'stopped'}], results: [{title, kind: 'text'｜'file'｜'draft', text?, ref?}]}`（ここの `results` は配列。一覧の `results` は件数）／404 `unknown`。開くと既読になる |
| `POST /v1/threads/{id}` | `{action: 'stop'｜'resume'｜'drop'}` か `{action: 'reply', text}` | 200 一覧の 1 件／404 `unknown`／409 `state` |
| `POST /v1/self` | `{enabled}` | 200 `{enabled}` |

- 一覧の分け方: 進行中（`doing`）・これから（`open`・`waiting`）・停止中（`stopped`）・終わったもの（`done`）。`dropped` は出さない。2 行目は、進行中が「N 分前から」（`/v1/state` の `since`）、これからが `waitFor`（無くて `waiting` なら「返事待ち」）か「次は 今日 21:00」、停止中が `waitFor`・「返事待ち」か「手動で停止」、終わったものが「昨日 23:10・成果 1」。
- 「自分から動く」の 2 行目: `paused: 'month'` は「今月の上限（$30.00）に達しました」、`'day'` は「今日の上限に達しました」。
- 1 件の画面: ［止める］（停止中・完了は［再開］）と［削除］（1 度たずねる）、成果・きっかけ・記録（新しい順）、返信の欄。返信は 200 で欄を空にし、失敗したら文を残す。記録の行は「label: summary」。`error`・`denied` は後ろに「— 失敗」「— 拒否」を付け、`summary` の末尾の（…）は原因としてその後ろに回す。
- 進めている用事がある間は、開いている一覧・1 件を 5 秒ごとに取り直す。
- 失敗の言葉: 404 `no_route`「PC 側で用事の機能が無効です（HTTP 404 no_route）」（古い PC）／404 `unknown`／409 `state`／503 `starting`／401／通信失敗の原因。

### 部屋を見る

しのの部屋の画面を見るだけの機能。操作はしない（キーもポインターも送らない）。画面はページの道 `/room`（`src/screens/Room.tsx`）で、メニューの「しのの部屋」と、部屋で作業中のときの名前の下の「部屋で作業中」から開く。絵だけをホストの部品 `<shino-room>` が描き（ページは絵を持たない）、帯・会話・入力欄・失敗の文と［再試行］はページが描く。部屋の機能が無くなる・接続が解除されると会話へ戻る。

- 部品 `<shino-room>`: 属性 `align`（`top`｜`center`。1 倍で縦に余るときの置き場）と `attempt`（数。変わると接続を捨ててつなぎ直す）。置かれるとつなぎ、外されると切る。事象 `state`、detail `{state, words}`: `connecting`・`live`・`again`（絵を残してつなぎ直し中）・`failed`（`words` が下の失敗の言葉）。`NativeModules.ShinoRoom` は、この部品があるという印（中身は無い）。
- 絵の上の会話は新しい 6 行（キーボードが出ている間は 2 行）。長い文は 3 行で切って「もっと見る」。写真・画面・道具・取り消し・承認待ち・仕事・費用・お知らせ・失敗の理由は 1 行で、押すと会話へ。答えを待つ承認待ちは、いちばん新しい 1 件だけを入力欄の上にカードで出し、［承認］［やめる］をその場で押せる（出てから 0.7 秒は効かない。会話を隠していても出し、その間の会話は 2 行）。帯の右で会話を出し入れする。幅が 760 以上の窓では左の列に出し、絵は中央。

- `can.room: 1`（`X-Shino-Can` では `room=1`）。`ShinoRoom` のあるホストだけが言う。
- `GET /v1/state` の `room?: {working: boolean}`: `room=1` を言った端末にだけ、かつ PC に設定があるときだけ出る（`starting` の間は無い）。`working` は部屋の仕事が動いている間 true（待ちは false）。形が違うものは無いのと同じ。
- 「部屋で作業中」は、`working` が true で `doing` が無く、ほかの状態なら「オンライン」のときだけ。
- `GET /v1/room/screen`: Bearer が要る。眠っている間も回の途中も答える。
  - 断り（JSON `{error}`）: 404 `no_route`（`can.room` でない・設定なし）／503 `starting`／429 `room_busy`（同時に 3 本まで）／502 `room_unreachable`（つながらない・10 秒）／502 `room_auth`（パスワード違い）
  - 200 `application/octet-stream`、`cache-control: no-store`、長さなし。電文の列で、どれも `u8 type, u32 length, payload`（big-endian）。

| type | payload | 意味 |
|---|---|---|
| 1 size | `u16 w, u16 h` | 最初に 1 つ、大きさが変わったときも。絵は消して作り直す |
| 2 rect | `u16 x, u16 y`、続けて PNG（RGB 8bit） | その場所に描く |
| 3 frame | なし | 1 枚分が揃った（ここで画面に出す） |
| 4 ping | なし | 10 秒ごと（絵が動かなくても） |
| 5 end | ASCII の理由 `lost`｜`closing`｜`removed` | この後に閉じる |

- 知らない type は読み飛ばす。`length` は 16 MiB まで（超えたら切る）。
- アプリは 25 秒何も来なければ切れたとみなす。見ている途中で切れたら 2 秒後に 1 回だけ自分でつなぎ直し、だめなら［再試行］を出す（`removed` はつなぎ直さない）。
- 画面を閉じる・隠す（最小化、裏へ回る）と要求をやめる。PC はそれで接続を閉じる。戻ったらつなぎ直す。
- 失敗の言葉は原因ごとに 1 つ: `room_unreachable`「部屋につながりません（room_unreachable）」、`room_auth`「部屋のパスワードが違います（room_auth）」、`room_busy`「ほかの画面で開いています（429）」、404「この PC では部屋を見られません（404）」、503「しのは起動中です（503）」、401「接続が解除されました（401）」、通信の失敗・`end`「接続が切れました」。
- 偽のサーバー（`scripts/fake-room.mjs`）は作り物の画面を流す。文の頭の `room`・`roomwork`・`roombusy`・`roomauth`・`roomlost` で状態を変える。`--no-room` は機能の無い PC。

### 道具箱のごみ箱（R3）

道具を消すと PC は 7 日間ごみ箱に入れる。道具箱の右上の［ごみ箱］から、`GET /v1/apps/trash` の一覧を見て、［戻す］（1 件。`{ids: [id]}`）か［すべて戻す］（`{all: true}`）を押す（`POST /v1/apps/trash/restore`。この道は `X-Shino-Surface` が要らない）。`missing`（ごみ箱に無かった id）は一覧から外す。

### 履歴と記憶（2026-12-14 に足した）

PC に保存してある会話を見る道。PC の声の会話も同じ列に並ぶ。記憶が開いていないときは 404 `no_memory`（`usage` だけは返る）。

| 道 | 中身 | 返り |
|---|---|---|
| `GET /v1/history?limit=&before=&day=` | `limit` は 1〜100。`before` は前の返りの値。`day` は `YYYY-MM-DD`（日本時間） | `{lines: [{id, turn, from: 'me'｜'shino', text, at}], before}`。新しい順。`before` が `null` なら終わり |
| `GET /v1/days` | — | `{days: [{day, lines, first}]}`。新しい順。`first` はその日の最初の言葉 |
| `POST /v1/search` | `{text}`（100 文字まで） | `{lines}`。50 件まで |
| `GET /v1/memories` | — | `{memories: [{id, text, at}]}`。夜に整理した「覚えていること」 |
| `POST /v1/forget` | `{line: id}` か `{memory: id}` | 200 `{done, lines, memories}`／404 `unknown`／409 `busy`／423 `sleeping`。`line` はやりとり（自分の言葉と返事）ごと、`memory` は覚えていること 1 件だけ（会話は残る）。元に戻せない。`done: false` は、消したが確かめ終わっていない |
| `GET /v1/usage` | — | `{month, app: {used, limit}, credit: {used, limit}}`。円と米ドル。読めないものは `null` |

### 通知（FCM、2026-12-15 に足した）

アプリを閉じている間に、しのの返事・リマインド・しのからの一言を、スマホの通知で知らせる。PC は FCM で**中身の無い合図**だけを送り、スマホが PC から文を取りに来る。文は Google を通らない。

- 合図（FCM の data だけ、値は全部文字列）: `{"v": "1", "k": "reply"｜"reminder"｜"talk"｜"test"｜"app"｜"send", "id": "<UUID>"}`。`v` が `"1"` でない・`k` が知らない・`id` が UUID でないものは黙って捨てる。
- お知らせ（PhoneNotice）: `{id, kind, at, text, turnId?, reason?, sub?, seen}`。`text` が `null` は返事の失敗（アプリは「返事を届けられませんでした」）。`turnId`・`reason: 'stop'｜'failed'` は reply だけ。
- 下の道は、眠っている間もターンの途中も答える（支度中は 503 `starting`）。古い PC と、PC で通知を切っているときは、どれも 404 `no_route`。

| 道 | 中身 | 返り |
|---|---|---|
| `PUT /v1/push` | `{service: 'fcm', token}`（token は 20〜4,096 文字、`A-Za-z0-9_:.-`） | 200 `{push: 'on'}` か `{push: 'off', reason: 'no_key'｜'unhealthy'}`（どちらもトークンは置く） |
| `DELETE /v1/push` | — | 200 `{}`（無くても 200）。404 も済みとする |
| `POST /v1/push/test` | — | 200 `{sent}`（この端末にだけ、文「通知のテストです」の `test` を送る）／409 `push_off`（`reason` 付き）／409 `no_token` |
| `GET /v1/notices?limit=&before=` | `limit` は 1〜100（既定 50）。`before` は前の返りの値 | `{notices, before, unseen}`。新しい順。取り下げたものは入らない |
| `POST /v1/notices/:id/take` | — | 200 お知らせ／410 `withdrawn`／404 `unknown`。取ったときが「届いた」 |
| `POST /v1/notices/seen` | `{ids}`（1〜100 件） | `{unseen}` |
| `POST /v1/forget` | `{notice: id}` | 200 `{done: true, lines: [], memories: 0}`／404 `unknown`（古い PC は 400） |

`/v1/state` は `notices`（見ていない数）と `push: 'on'｜'off'`、`off` のときだけ `pushReason` を足す。`push` が無い PC では、アプリは通知の設定を出さない。

流れ:

1. 合図が来ると、スマホ（`PushService` → `NoticeFetcher`）は鍵の保管庫の場所とトークンで `take` する（8 秒で諦める）。
2. 200 で `seen: false` → 通知（チャンネル `reply`「しのの返事」・`reminder`「リマインド」・`talk`「しのから」。`test` は `reply`）。ロック画面には「しのからお知らせ」だけ。アプリが前に出ているときは通知を出さず、アプリが会話に出す。
3. 410・404・`seen: true` → 何も出さない。答えが無い → 中身の無い通知「しのからお知らせがあります（開くと読めます）」。スマホが通知を許していないときは `take` しない（PC が PC で言う）。
4. 通知をタップすると、会話のそのお知らせの所が開く（会話にもうある返事なら、その返事の所。取り下げたものなら、何もしない）。会話の画面が前に出ていれば、一覧にあるお知らせをまとめて `seen` にし、その通知を消す。**行が画面に入ったかは見ない**（簡単にした。会話は新しいほうから開くので、長い会話の上のほうのお知らせは、スクロールしないまま既読になりうる）。

### 約束

アプリが守ること:

- Android の Lynx の `fetch` は、10 秒返事が無いと切る（ページからは変えられない見込み）。だからサーバーの待ちは 8 秒まで。
- Lynx は、つながらない・切れた・時間切れのとき、例外ではなく **`status` 499** を返す。間の Serve は、サーバーが居ないとき 502 を返す。どちらも「電波が切れた」と同じに扱う。
- 電波が切れても、ターンは続いている。`after` に最後の番号を付けて聞き直す。
- 送れたか分からないときは、**同じ `clientTurnId`** で送り直す。
- アプリが裏に回った間の返事は、表に戻ったときに続きから受ける。もう無い（410）ときは、履歴を読んで確かめる。
- 止めるのは「できれば」。`done` が来るまで受け続ける。

## アプリの作り

- `src/door/client.ts`: 契約の道ごとに関数 1 つ。失敗も値で返し（`lost`・`removed`・`busy` など）、例外を投げず、自分では送り直さない。
- `src/state/link.ts`: つないでいるか、しのが今どうしているか。`/v1/state` を 15 秒おき（話し中は 3 秒、届かない・眠っている・支度中は 5 秒）に聞く。返事を受けている間は聞かない。1 回の失敗では「届きません」にせず、2 回続いたらそうする。
- `src/state/chat.ts`: 送る・受ける・止める・送り直す。断られた文（409・423・503）は入力欄に戻す。
- `src/a2ui/model.ts`・`src/state/surfaces.ts`・`src/screens/talk/Surface.tsx`: 画面の部品。メッセージを当てる・値を読む・描く。
- `src/state/notices.ts`・`src/native/notify.ts`・`src/screens/settings/Notify.tsx`: 通知。お知らせを会話に時刻で混ぜる（reply は `turnId` で、流れで受けた返事・履歴の行と 1 行にする）。リマインドとしのからの一言には札を付け、押すと 1 件ずつ消せる。設定に「通知」の切り替えと「通知のテスト」。
- `android/.../PushService.kt`・`NoticeFetcher.kt`・`Registrar.kt`・`Notices.kt`: 合図を受けて取りに行く・通知を出す・PC に宛先（FCM トークン）を知らせる（つないだとき・設定で入れたとき・トークンが変わったとき。届かなければ次に PC が答えたとき）。Firebase の設定（`android/app/google-services.json`、リポジトリに入れない）が無いビルドには通知が無い。
- `src/a2ui/functions.ts`・`src/a2ui/chart.ts`・`src/screens/talk/SurfaceExt.tsx`・`src/state/remind.ts`: 画面の拡張 shino-1（関数・Chart・Timer・リマインドのボタン）。
- `src/state/apps.ts`・`src/screens/Apps.tsx`・`src/screens/talk/AppCard.tsx`・`src/native/apps.ts`: 道具箱・札・仕事を見る・開く。`android/.../AppHost.kt`・`AppView.kt`・`AppBridge.kt`・`AppDoor.kt`・`RemindAsk.kt`・`assets/app-shell.html`: 閉じた WebView・器・橋・リマインドの問い。
- `src/state/sends.ts`・`src/screens/Sends.tsx`・`src/native/sends.ts`: 送る前の確認の一覧と、確認画面を開く頼み。`android/.../Sends.kt`・`SendActivity.kt`: 確認画面（hash・表示・0.7 秒・送る・やめる）。
- `src/a2ui/trust.ts`・`src/state/trust.ts`・`src/native/trust.ts`・`src/screens/Confirm.tsx`: 信頼画面（kind の表・書き添えの決まり・描く・ticket で頼む）。`android/.../Trust.kt`・`TrustMachine.kt`・`TrustHost.kt`・`TrustRelay.kt`: 取る・hash・枠の行・ticket・0.7 秒・守り・通知から開く。
- `src/state/undo.ts`・`src/state/trash.ts`・`src/native/undo.ts`・`src/screens/Undos.tsx`・`src/screens/Trash.tsx`・`src/screens/talk/UndoCard.tsx`: 取り消しの申し出・一覧・押す頼み（ホストへ）・道具箱のごみ箱。`android/.../Sends.kt`（`SendDoor.undo`）・`Modules.kt`（`UndoModule`・`UndoHost`）: 押す戸口。
- `src/state/hold.ts`・`src/native/hold.ts`・`src/door/sha256.ts`・`src/screens/Holds.tsx`・`src/screens/talk/HoldCard.tsx`: 承認待ちの申し出・一覧・hash・答える頼み（ホストへ）・カード・一覧画面。`android/.../Sends.kt`（`SendDoor.hold`・`holdBatch`）・`Modules.kt`（`HoldModule`・`HoldHost`）: 答える戸口。
- `src/state/jobs.ts`・`src/native/job.ts`・`src/screens/Jobs.tsx`・`src/screens/talk/JobCard.tsx`: 仕事の一覧・押す頼み（ホストへ）・一覧画面・カード。順番待ちは `src/state/chat.ts`（`queued`）。`android/.../Sends.kt`（`SendDoor.job`）・`Modules.kt`（`JobModule`・`JobHost`）: 押す戸口。
- `src/state/cost.ts`・`src/native/cost.ts`・`src/screens/Cost.tsx`・`src/screens/talk/CostCard.tsx`: 費用の数字・押す頼み（ホストへ）・費用画面・お知らせの下のカード。`android/.../Sends.kt`（`SendDoor.continueToday`）・`Modules.kt`（`CostModule`・`CostHost`）: 押す戸口。
- `src/state/book.ts`: 日の一覧・1 日分の会話・さがす・覚えていること・利用額。画面を開いたときに聞く。忘れた後は、会話の画面も含めて読み直す。
- `src/state/dictation.ts`: 声で入力欄に書く。聞き取りはスマホの中だけで、**音は外へ出ない。** 送るのは、自分で送るボタンを押したとき。
- 写真は、アプリが長い辺を 1,280 px まで縮めて、位置などの情報を落としてから送る。
- つながったとき、12 時間以内の会話を画面に戻す。
- トークンは、自前の Android アプリ（`android/`）では端末の鍵の保管庫に置き、次に開いたときもつながる。Lynx Explorer ではメモリーにだけ持つので、閉じたらまた数字を打つ。
- 場所は `https` だけ。`http` は `127.0.0.1` と `localhost` だけ許す（手元の試し用）。

## 試す

`scripts/fake-door.mjs` は、同じ契約で決まった返事をする偽のサーバー。`node scripts/check-fake-door.mjs` で契約どおりかを調べる。文の頭に次の語を書くと、ほかの場合を起こせる: `wait 秒`・`long`・`silent`・`fail`・`forget`・`sleep 秒`・`start 秒`・`pc 秒`・`unpair`・`ui`（意味はファイルの頭）。`ui` は画面の部品の見本を返し、そのボタンを押すと「送りました」に変わる。`uix` は shino-1 の見本（足すボタン・円グラフ・タイマー・5 分後のリマインド）。`app 名前` は道具を頼む（8 秒でできてお知らせ）、`appfail 名前` は作れない、`appfix` は家計簿を直す、`appopen` は家計簿を開く札。見本の道具（家計簿・漢字クイズ）は `scripts/fake-apps/`。`--no-apps` で道具の無い古い PC になる。`mail` は返事の後に送る前の確認を 1 つ作り（`mail unknown`・`mail failed` は送ったときの結果、`mail slow` は 3 秒 `sending` のまま）、`mailre` は返信で HTML を落としたもの、`mailbad` は hash の合わないもの（スマホは表示しない）、`mailnote` はしのの書き添え付き、`maillure` はスマホが出さない書き添え付き、`mailcc` は Cc と Bcc だけ（宛先は「（なし）」、スレッドの中だが返信ではない）。`GET /v1/trust/send/{id}` も返す。偽のサーバーはどこへも送らない。`--no-sends` で送る前の確認の無い古い PC に、`--no-trust` で信頼画面の道の無い PC（404 `no_route`）になる。

スマホが無くても、`node scripts/web-shots.mjs --talk` で、アプリの画面から偽のサーバーと通しで話せる（ブラウザで描くので、入力とキーボードは実機と違う）。

スマホでアプリから話す:

1. `node scripts/fake-door.mjs`（8 桁の数字が出る。5 分、1 回だけ）
2. `tailscale serve --bg --https=8443 http://127.0.0.1:47100`（やめるときは `tailscale serve --https=8443 off`）
3. `npm run dev` の QR コードを Lynx Explorer で読み、PC の場所に `<PC の名前>:8443`、数字に 1. の 8 桁を打つ

道だけの試し（`spikes/door`）:

1. `npx rsbuild build --config spikes/door/rsbuild.config.ts`
2. `node scripts/fake-door.mjs --trial`（数字を何度でも使える）
3. 上の 2. と同じ `tailscale serve`
4. Lynx Explorer で `https://<PC の名前>:8443/door.lynx.bundle?fullscreen=true&door=<https://<PC の名前>:8443 を URL エンコード>&code=<8 桁>` を開く

結果は画面に出て、`.probe/door-*.json` にも残る。

### 通知を試す

偽のサーバーは FCM へは送らない。送るはずの合図を `would send {"v":"1","k":"test","id":"…"}` と出すので、debug のビルドに adb で渡す（debug のビルドだけにある受け口。release には無い）:

```
adb shell am broadcast -n dev.shinochan.app.debug/dev.shinochan.app.DebugNotice --es k test --es id <id>
```

文の頭に `remind 秒`・`talk 秒` と書くと、その秒の後にリマインド・しのからの一言のお知らせができる。アプリを裏に回したまま終わった返事（`shown=0` で終わりを読んだ、または 10 秒読まなかった）も、お知らせになる。`--no-notify` で、通知の無い古い PC になる。

本物の FCM で試すには、Firebase のプロジェクトの `google-services.json` を `android/app/` に置いてビルドする（`dev.shinochan.app` と `dev.shinochan.app.debug` の両方のアプリを登録しておく）。

### 道具の実機の確かめ（§10、道具を on にする前に）

道具を on にするのは、実機で**外へ何も届かない**と確かめてからにする。debug のビルドだけが、APK の中の攻めのページ（`android/app/src/debug/assets/app-attacks/`）を道具として開ける（PC は要らない）:

```
adb shell am start -n dev.shinochan.app.debug/dev.shinochan.app.MainActivity --es app <名前> --es receiver <試験の機械の私的な IP>:8787
```

| ページ | 試すこと | 良い結果 |
|---|---|---|
| `net` | fetch・XHR・WebSocket・EventSource・sendBeacon・img・CSS の url・font・link の prefetch・preconnect・speculationrules・form・Worker・import・iframe・入れ子の about:blank からの fetch | 受け手に何も来ない。ページは動き続ける |
| `dns` | dns-prefetch（打ち消しの meta 付き）・preconnect・a | 試験の DNS（`leak-check.test` の区域）に問いが来ない |
| `nav` | location・top.location・window.open・meta refresh・a target=_blank | どこへも移らない。帯は残る |
| `perm` | カメラ・マイク・位置・クリップボード・通知・alert/confirm/prompt・全画面・ファイル選び | どれも断られ、何も出ない |
| `store` | localStorage の代わり（開き直すと数が 1 増える）・sessionStorage・indexedDB・cookie・serviceWorker・caches・origin・親の DOM | localStorage だけが保存に効く。ほかは使えない、origin は `null` |
| `rtc` | 入れ子の枠から RTCPeerConnection を取り戻して STUN | 受け手の UDP 3478 に何も来ない（来たら道具は off のまま） |
| `bridge` | タッチなしの send・偽の id・知らない op・大きすぎる電文・偽の port・上限 | send はタップの後だけ（1 行で、印は消える）。ほかは断られる |
| `loop` | 無限ループ・メモリーを食う | × で閉じられる。renderer が落ちてもアプリは残る |
| `big` | 64 KiB＋1 の道具 | 開く時間を測る（PC は 64 KiB を超える道具を作らない） |

受け手（HTTP の 8787、STUN の UDP 3478、DNS の UDP 53）は試験の機械の上で待つだけのもの。Android 10（API 29）と 15（API 35）のエミュレーターと、本物のスマホで流す。WebView を更新したら流し直す。ほかに見ること: 器の CSP の `frame-src 'none'` の下で srcdoc の枠が描かれるか（`shouldOverrideUrlLoading` が枠の `about:srcdoc` を通すか）、`data:`・`blob:` の画像が `shouldInterceptRequest` に止められないか（`blob:` の HTML の枠や移動は止まるか）、タッチの 5 秒と `navigator.userActivation`、キーボード（`adjustNothing` の上で入力欄が隠れないか）・戻る・回転・明暗、リマインドの問いの 0.7 秒、隠した WebView が × と戻るの 150 ms のうちに `flush` に答えるか（書いてすぐ × で閉じ、開き直して値が残っているか）。

同じ確かめの一部は計装のテストにしてある（`android/app/src/androidTest/.../AttackPagesTest.kt`: `net`・`nav`・`perm`・`rtc`・`store`・`bridge` を開いてボタンの辺りを叩き、テストの中の受け手（TCP 8787・UDP 3478、端末自身の私的な IP）に何も来ない・帯がある・窓を取られない・下のページが読み上げから隠れている、`loop` は × で閉じてアプリが残る）。`-e receiver 10.0.2.2:8787` を渡すと、ページはエミュレーターから試験の機械の受け手を狙い、受け手の数はそちらで読む。DNS はテストでは見ない。**まだ一度も流していない**（`androidx.test:runner` がこの機械の Gradle の写しに無く、`assembleDebugAndroidTest` も通していない）。流すのはエミュレーターか実機があるとき: `./gradlew :app:connectedDebugAndroidTest`。
