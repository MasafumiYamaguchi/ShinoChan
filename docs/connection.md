# 会話の頭脳につなぐ方法

2026-12-13 に決めた。まずは文字だけ。声は別に考える。

- アプリは HTTP と JSON で話す。つなぐ先は PC の中だけで待つサーバーで、外からは Tailscale Serve（HTTPS、自分の tailnet の中だけ）を通す。
- 返事は **long polling** で受ける。届く単位は文ごとなので、SSE にしても速くならない。1 文字ずつ出る見た目はアプリが作る。
- 認証は端末ごとのトークン。サーバーの画面に出る 8 桁の数字をアプリで打つと、1 回だけもらえる。
- つなぐ先の名前と IP は、このリポジトリに入れない（公開なので）。

## 契約（v1）

`/v1/pair` のほかは `Authorization: Bearer <token>` が要る。無い・違うときは 401。`Origin` の付いた要求（ブラウザのページから）は、どの道も 403 `origin`。

| 道 | 中身 | 返り |
|---|---|---|
| `POST /v1/pair` | `{code, deviceName}` | 200 `{token, deviceId}`／403 `wrong`（数字が違う）／429（数字が出ていない・期限切れ・5 回まちがえた）／409 `full`（8 台つないでいる） |
| `GET /v1/state` | — | `{state: 'ready'｜'busy'｜'starting'｜'sleeping', until?, activeTurnId?}` |
| `POST /v1/turns` | `{clientTurnId, text}`（2,000 文字まで） | 202 `{turnId}`／200（同じ `clientTurnId`）／409 `busy`／413／423 `sleeping`／503 `starting` |
| `GET /v1/turns/:id/events?after=n` | n より後の事象。無ければ 8 秒まで待つ | 200 `{events, next, done}`／404（分からない）／410（もう無い） |
| `POST /v1/turns/:id/cancel` | — | 202／200（もう終わっている） |

形が違うときは 400。`clientTurnId` は英数字と `_` `-` で 8〜64 文字、`deviceName` は 1〜40 文字。

事象は `{n, type, ...}`。`type` は次のどれか。

| type | 中身 | 意味 |
|---|---|---|
| `thinking` | — | 考え始めた（受けた直後に 1 回。長く考えるときは、一言の後にもう一度） |
| `text` | `text` | 返事の一部。届いた順につなげる |
| `silent` | — | 返事をしなかった |
| `forgotten` | `turnId`（`null` もある） | 示したターンと、この頼みの文を画面から消す |
| `done` | `reason: 'stop'｜'cancelled'｜'failed'` | 終わり |

アプリが守ること:

- Android の Lynx の `fetch` は、10 秒返事が無いと切る（ページからは変えられない見込み）。だからサーバーの待ちは 8 秒まで。
- Lynx は、つながらない・切れた・時間切れのとき、例外ではなく **`status` 499** を返す。間の Serve は、サーバーが居ないとき 502 を返す。どちらも「電波が切れた」と同じに扱う。
- 電波が切れても、ターンは続いている。`after` に最後の番号を付けて聞き直す。
- 送れたか分からないときは、**同じ `clientTurnId`** で送り直す。
- 止めるのは「できれば」。`done` が来るまで受け続ける。

## 試す

`scripts/fake-door.mjs` は、同じ契約で決まった返事をする偽のサーバー。`node scripts/check-fake-door.mjs` で契約どおりかを調べる。

スマホから届くかの試し（`spikes/door`）:

1. `npx rsbuild build --config spikes/door/rsbuild.config.ts`
2. `node scripts/fake-door.mjs --trial`（8 桁の数字が出る）
3. `tailscale serve --bg --https=8443 http://127.0.0.1:47100`（やめるときは `tailscale serve --https=8443 off`）
4. Lynx Explorer で `https://<PC の名前>:8443/door.lynx.bundle?fullscreen=true&door=<https://<PC の名前>:8443 を URL エンコード>&code=<8 桁>` を開く

結果は画面に出て、`.probe/door-*.json` にも残る。
