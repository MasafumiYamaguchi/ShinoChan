# ShinoChan

メイドの「しの」と、文字でも声でも話せるスマホアプリ。

## いまの状態

画面はデザインシステムの全部（ホーム・会話・音声・ドロワー・「＋」シート・プロフィール・設定）。中身はまだモック（返事は決まった文を少しずつ流すだけ、音声・記憶・利用額も仮）。技術の選び方は [docs/tech-stack.md](docs/tech-stack.md)。表示の確かめ方（lint・モックとの配置の比較・Maestro）は [docs/visual-testing.md](docs/visual-testing.md)。

## 技術

[Lynx](https://lynxjs.org/)（ReactLynx + TypeScript）。ビルドは Rsbuild、テストは Rstest、整形は Biome。詳しくは [docs/tech-stack.md](docs/tech-stack.md)。

## 開発

Node.js 20.19 以上（または 22.12 以上）。

```sh
npm install
npm run dev      # 開発サーバー。端末に出る QR コードを Lynx Explorer で読む
npm run build    # dist/main.lynx.bundle を作る
npm test         # Rstest
npm run check    # Biome（整形と lint）
npm run tokens   # design/tokens.json から tokens.css と colors.ts を作り直す
```

dev サーバーは `scripts/dev-host.mjs` で、待ち受けと QR のアドレスを選ぶ：環境変数 `SHINOCHAN_DEV_HOST` → Tailscale（100.64.0.0/10）→ 家の LAN の順。WSL などの仮想アダプターは除く（rspeedy の既定では WSL の 172.x が選ばれ、スマホから fetch エラーになった）。選んだアドレスだけで待ち受けるので、PC からも `localhost` ではなくそのアドレスで開く。ポートは 3100 に固定（使用中なら起動に失敗する。表示の計測や Maestro がこの番号を使う）。

実機で見るには Lynx Explorer が要る。Android は配布版がある。iOS は配布版がシミュレーター用だけで、実機にはソースからビルドする（[Quick Start](https://lynxjs.org/guide/start/quick-start.html)）。

## しの

黒いロングドレスに白いフリルのエプロンとヘッドドレス、黒髪、細い丸眼鏡。物静かで、ていねいに話す。
