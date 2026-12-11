# ShinoChan

メイドの「しの」と、文字でも声でも話せるスマホアプリ。

## いまの状態

準備中。画面のデザイン（色・文字・部品・画面のモック）は決まりつつあり、実装はこれから始める。いまの `src/` は Lynx の雛形のサンプルのまま。

## 技術

[Lynx](https://lynxjs.org/)（ReactLynx + TypeScript）。ビルドは Rspeedy、テストは Rstest。雛形は `create-rspeedy@0.19.2` の `rspeedy-react-ts`。

## 開発

Node.js 20.19 以上（または 22.12 以上）。

```sh
npm install
npm run dev      # 開発サーバー。端末に出る QR コードを Lynx Explorer で読む
npm run build    # dist/main.lynx.bundle を作る
npm test         # Rstest
```

dev サーバーは `lynx.config.ts` で、待ち受けと QR のアドレスを選ぶ：環境変数 `SHINOCHAN_DEV_HOST` → Tailscale（100.64.0.0/10）→ 家の LAN の順。WSL などの仮想アダプターは除く（rspeedy の既定では WSL の 172.x が選ばれ、スマホから fetch エラーになった）。選んだアドレスだけで待ち受けるので、PC からも `localhost` ではなくそのアドレスで開く。

実機で見るには Lynx Explorer が要る。Android は配布版がある。iOS は配布版がシミュレーター用だけで、実機にはソースからビルドする（[Quick Start](https://lynxjs.org/guide/start/quick-start.html)）。

## しの

黒いロングドレスに白いフリルのエプロンとヘッドドレス、黒髪、細い丸眼鏡。物静かで、ていねいに話す。
