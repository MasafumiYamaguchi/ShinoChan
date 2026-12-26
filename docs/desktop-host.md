# PC の版（`desktop/`）

同じアプリ（Lynx の web 版）を Windows の窓で開き、同じ PC のしのと文字で話す。ゲームが GPU を使っているあいだも話せるように、GPU は使わない（すべてソフトウェアで描く）。Electron 45、`node_modules` なし。

## 作る・動かす

```sh
npm run build:desktop   # dist-desktop/（このままで動く。git に入らない）
npm run check:desktop   # 偽のサーバーにつないで、本物の Electron で一通り確かめる
electron dist-desktop --state-dir <絶対パス> [--port 47100] [--dev]
```

`check:desktop` の Electron は環境変数 `SHINO_ELECTRON` で指す。47100（本物のしの）には決してつながない。スクリーンショットは `.maestro-out/desktop/`。`--shot <png> --shot-after <ms>` は、窓を撮って終わる。

## 起動する側との約束（標準入出力）

合い鍵が無いか、起動時の `GET /v1/state` が 401 なら、標準出力に `{"kind":"desk-pair"}` を 1 行出し、標準入力の `{"kind":"desk-code","code":"12345678"}` を 60 秒待つ。端末名は「デスクトップ」。つながらない・503 `starting` の間は 2 秒ごとに試し直す。アプリが描けたら `{"kind":"desk-ready"}`。ほかの行は出さない（空行は無視してよい）。会話の文は出さない。標準入力が閉じても何もしない。

## 中身

- 窓の http の要求は、すべて主プロセスが答える。`http://127.0.0.1:<port>` の画面と部品、`/v1/…` の中継、`/desk/api/…` だけで、ほかは断る。
- `/v1` の中継は、`Origin`・`Referer`・`Cookie`・確認の印を落とし、`Authorization` を本物の合い鍵に差し替える。`/v1/pair` はページから呼べない。
- 合い鍵は `safeStorage` で暗号化して state-dir に置き、ページには渡さない（ページが持つのは代わりの `desktop`）。
- モジュール: `ShinoHost`・`ShinoKeep`・`ShinoClip`・`ShinoPick`・`ShinoUndo`・`ShinoCost`・`ShinoHold`・`ShinoJob`・`ShinoRoom`。確認の印 `X-Shino-Surface: confirm` を付けるのは主プロセスだけ。道具・送る前の確認・信頼画面・通知・音声入力・リマインドは無い（画面にも出ない）。
- しのの部屋（`docs/connection.md` の「部屋を見る」）の絵は、部品 `<shino-room>`（`web/room.js`。`lynx-view` の中に作られる custom element）が `<canvas>` に描く。電文の読み方と拡大の計算は `web/room-core.js`。ホイールで拡大（1〜6 倍）、ドラッグで動かす、ダブルクリックで戻す。最小化している間はつながない。部屋を出している間だけ、ページは窓の幅いっぱいになる。
- Enter で送る、Shift+Enter で改行（日本語入力の変換中は送らない）、Esc で戻る。幅が 760px を超える窓では、中央に 760px で出す（しのの部屋を除く）。
- 画面の「再接続」は、数字を打たずにつなぎ直す。
- 送る前の確認（信頼画面）が無いので、PC の「承認待ち」でないメールの送信は、ここではできない。
