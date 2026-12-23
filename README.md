# ShinoChan

メイドの「しの」と、文字で話すスマホアプリ。

## いまの状態

文字の会話ができる。PC の側のしのにつなぎ（8 桁の数字）、送り、返事を文ごとに受け、止め、電波が切れても続きから受ける。メニューから、これまでの会話（日ごと）、言葉でさがす、しのが覚えていること、今月の利用額が見られ、会話は 1 往復ずつ、覚えていることは 1 件ずつ忘れてもらえる。しのが自分でしたことは、返事の下の［取り消す］・［戻す］と、設定の「取り消せること」から取り消せる（押すのはホストだけ。自前の Android アプリのみ）。消した道具は 7 日間、道具箱のごみ箱にある。設定の「今月の利用額」から、ドルと円の費用（種類別・30 日）と、暴走止めの［今日は続ける］が見られる（押すのはホストだけ）。戻せないことは、しのが実行せず「承認待ち」に置き、返事の下の［承認］［やめる］と、設定の「承認待ち」から答える（押すのはホストだけ）。PC が塞がっていても、送ると順番待ちに入り（「順番待ち（N 番目）」）、設定の「仕事」で、動いている仕事・止まった仕事を［止める］［続ける］（押すのはホストだけ）。つなぎ方と約束は [docs/connection.md](docs/connection.md)。

PC（Windows）の版もある（`desktop/`。GPU を使わず、同じ PC のしのと話す。[docs/desktop-host.md](docs/desktop-host.md)）。

次のものは Lynx Explorer には無く、自前の Android アプリ（`android/`）で開いたときだけボタンが出る：写真を 1 枚選んで見せる、声で入力欄に書く（聞き取りはスマホの中だけで、音は外へ出ない）、返事を写す、テキストファイルの中身を入力欄に入れる、つないだ相手を覚えておく、戻る操作。しのの声は出さない。iOS のアプリはまだ無い。

技術の選び方は [docs/tech-stack.md](docs/tech-stack.md)。表示の確かめ方（lint・モックとの配置の比較・Maestro）は [docs/visual-testing.md](docs/visual-testing.md)。

## 技術

[Lynx](https://lynxjs.org/)（ReactLynx + TypeScript）。ビルドは Rsbuild、テストは Rstest、整形は Biome。詳しくは [docs/tech-stack.md](docs/tech-stack.md)。

## 開発

Node.js 20.19 以上（または 22.12 以上）。

```sh
npm install
npm run dev      # 開発サーバー。端末に出る QR コードを Lynx Explorer で読む
npm run build    # dist/main.lynx.bundle を作る
npm test         # Rstest
npm run check    # Biome（整形と lint）と Lynx 用の lint
npm run shots    # スマホ無しで全画面を描いてスクショ（.maestro-out/web/）
npm run build:desktop # PC の版を dist-desktop/ に作る
npm run tokens   # design/tokens.json から tokens.css と colors.ts を作り直す
```

dev サーバーは `scripts/dev-host.mjs` で、待ち受けと QR のアドレスを選ぶ：環境変数 `SHINOCHAN_DEV_HOST` → Tailscale（100.64.0.0/10）→ 家の LAN の順。WSL などの仮想アダプターは除く（rspeedy の既定では WSL の 172.x が選ばれ、スマホから fetch エラーになった）。選んだアドレスだけで待ち受けるので、PC からも `localhost` ではなくそのアドレスで開く。ポートは 3100 に固定（使用中なら起動に失敗する。表示の計測や Maestro がこの番号を使う）。

実機で見るには Lynx Explorer が要る。Android は配布版がある。iOS は配布版がシミュレーター用だけで、実機にはソースからビルドする（[Quick Start](https://lynxjs.org/guide/start/quick-start.html)）。

## しの

黒いロングドレスに白いフリルのエプロンとヘッドドレス、黒髪、細い丸眼鏡。物静かで、ていねいに話す。
