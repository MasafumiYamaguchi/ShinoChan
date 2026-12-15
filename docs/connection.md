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
| `GET /v1/state` | — | `{state: 'ready'｜'busy'｜'starting'｜'sleeping', until?, activeTurnId?, pictures?, notices?, push?, pushReason?}`。`pictures: true` のときだけ写真を受ける。`notices`・`push` は下の「通知」 |
| `POST /v1/turns` | `{clientTurnId, text, picture?, action?}`（`text` は 2,000 文字まで） | 202 `{turnId}`／200（同じ `clientTurnId`）／409 `busy`／413／415 `no_pictures`／423 `sleeping`／503 `starting` |
| `GET /v1/turns/:id/events?after=n&shown=0` | n より後の事象。無ければ 8 秒まで待つ。`shown=0` はアプリが画面に出ていないとき（無ければ 1） | 200 `{events, next, done}`／404（分からない）／410（もう無い） |
| `POST /v1/turns/:id/cancel` | — | 202／200（もう終わっている） |

形が違うときは 400。`clientTurnId` は英数字と `_` `-` で 8〜64 文字、`deviceName` は 1〜40 文字。

`picture` は JPEG を base64 にしたもの（`data:` の頭は付けない、900,000 文字まで）で、1 つの文に 1 枚。写真だけなら `text` は空でよい。

`action` は画面の部品のボタンを押したとき（下の「画面の部品」）。

事象は `{n, type, ...}`。`type` は次のどれか。

| type | 中身 | 意味 |
|---|---|---|
| `thinking` | — | 考え始めた（受けた直後に 1 回。長く考えるときは、一言の後にもう一度） |
| `text` | `text` | 返事の一部。届いた順につなげる |
| `silent` | — | 返事をしなかった |
| `forgotten` | `turnId`（`null` もある） | 示したターンと、この頼みの文を画面から消す |
| `ui` | `messages` | 画面の部品（A2UI）。`text` の後、`done` の前に来る |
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

- 合図（FCM の data だけ、値は全部文字列）: `{"v": "1", "k": "reply"｜"reminder"｜"talk"｜"test", "id": "<UUID>"}`。`v` が `"1"` でない・`k` が知らない・`id` が UUID でないものは黙って捨てる。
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
- `src/state/book.ts`: 日の一覧・1 日分の会話・さがす・覚えていること・利用額。画面を開いたときに聞く。忘れた後は、会話の画面も含めて読み直す。
- `src/state/dictation.ts`: 声で入力欄に書く。聞き取りはスマホの中だけで、**音は外へ出ない。** 送るのは、自分で送るボタンを押したとき。
- 写真は、アプリが長い辺を 1,280 px まで縮めて、位置などの情報を落としてから送る。
- つながったとき、12 時間以内の会話を画面に戻す。
- トークンは、自前の Android アプリ（`android/`）では端末の鍵の保管庫に置き、次に開いたときもつながる。Lynx Explorer ではメモリーにだけ持つので、閉じたらまた数字を打つ。
- 場所は `https` だけ。`http` は `127.0.0.1` と `localhost` だけ許す（手元の試し用）。

## 試す

`scripts/fake-door.mjs` は、同じ契約で決まった返事をする偽のサーバー。`node scripts/check-fake-door.mjs` で契約どおりかを調べる。文の頭に次の語を書くと、ほかの場合を起こせる: `wait 秒`・`long`・`silent`・`fail`・`forget`・`sleep 秒`・`start 秒`・`pc 秒`・`unpair`・`ui`（意味はファイルの頭）。`ui` は画面の部品の見本を返し、そのボタンを押すと「送りました」に変わる。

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
