# 技術スタック

2026-12-12 に決めた構成。Lynx 4.2 / ReactLynx 0.129 の時点で調べた。

## 決めたこと

| 層 | 使うもの | 理由・注意 |
|---|---|---|
| フレームワーク | Lynx（ReactLynx + TypeScript strict） | |
| ビルド | Rsbuild 2 + `pluginReactLynx`（雛形は `@lynx-js/create-lynx` 0.2.2 の `rsbuild-react-ts`） | Lynx 公式が Rspeedy より Rsbuild を推奨。`create-rspeedy` は deprecated |
| レイアウト | `defaultDisplayLinear: false`（既定を flex）、`enableCSSInheritance: true` | Web と同じ感覚で書く。文字の書体・色・行送りは親から継ぐ |
| UI 部品 | `@lynx-js/lynx-ui`（headless、公式） | Sheet・Swiper・SwipeAction・Dialog・Toast・Switch など。見た目はデザインシステムで付ける。いまは Sheet（ドロワー・「＋」）、Switch、List を使用。`pluginReactLynx({ enableNewGesture: true })` が要る |
| スタイル | CSS Modules（`*.module.css`）+ トークンの CSS 変数 | Tailwind は使わない（Lynx の preset は v3 限定で未安定） |
| トークン | `design/tokens.json` → `npm run tokens` → `src/styles/tokens.css`・`src/theme/colors.ts` | 正はデザインシステム。`tokens.json` を差し替えて再生成する。テーマは `theme-light` / `theme-dark`（`theme-auto` は prefers-color-scheme に従う） |
| 文字 | M PLUS Rounded 1c（OFL 1.1）を TTF で同梱、太さごとに別 family（`ShinoRounded-400/500/700/800`） | Lynx の `@font-face` は font-weight 記述子を持たない。`scripts/subset-fonts.py` で JIS 第1水準まで絞って 1 太さ約 1.6 MB（元 3.4 MB） |
| アイコン | `<svg content>` にデザインシステムの線の形（`src/ui/icons.ts`）、色は `colors.ts` から | SVG の色は属性なので、テーマを JS（Zustand）にも持つ |
| 状態 | Zustand（UI の状態）、TanStack Query（サーバーのデータ、未導入） | |
| 画面遷移 | React Router v6 + MemoryRouter | 公式に手順がある。ReactLynx は React 17 API |
| 動き・ジェスチャ | Main Thread Script、`@lynx-js/motion`、`@lynx-js/gesture-runtime` | motion は experimental。lynx-ui が中で使う範囲から |
| 会話の一覧 | lynx-ui の `List`（中身はネイティブの `<list>`） | カリングと要素の再利用はネイティブ側がする。JS の仮想化（TanStack Virtual など）は使わない（DOM の計測に頼るので Lynx に合わない）。流れてくる途中の返事は別の部品が streaming の slice だけを購読し、確定済みの項目は再描画しない。開いたときは `initialScrollIndex` で末尾から |
| 返事の流れ込み | 流れている最後の1件だけを別の部品・別のストアの切り出しにし、確定したメッセージは描き直さない。本文はネイティブの `<markdown>` 要素 | 長い会話の重さは、一覧の長さよりトークンごとの再描画が効く |
| チャットの動き | 下への張り付き（`scrollToPosition`）、古い会話の読み込み（`upper-threshold-item-count`）、位置ずれ防止（`experimental-search-ref-anchor-strategy`）、キーボード回避（話題の提案と入力欄を absolute の dock にまとめ、`keyboardstatuschanged` の高さぶん dock だけを translateY で上げる。他の要素は動かさない。曲線は Android の IME と同じ 285ms・cubic-bezier(0.2, 0, 0, 1)。Lynx は動きの始まりと終わりしか送らないので、フレーム単位の同期は自前ホストアプリの WindowInsetsAnimation が要る。`src/ui/useKeyboardHeight.ts`） | 下から積むモードもキーボード回避も無いので自前 |
| 試験・整形 | Rstest + `@lynx-js/react/testing-library`、Biome | |

## まだ決めていないこと

- **ホストアプリ**：自前の薄い Android アプリ（`android/`、Kotlin、arm64 だけ）。UI を作る間は Lynx Explorer でもよい。モジュールは `src/native/` に型があり、無い所（Lynx Explorer、Web 版）ではその機能のボタンを出さない。Live2D と iOS はまだ。Sparkling は音声の API が無いので見送る案。
- **声のモード**：公式のマイク・再生モジュールも WebSocket も無い。取得・再生・停止・送受信をまとめてネイティブモジュール（autolink の npm パッケージ）にし、JS は操作と状態だけ持つ案。
- **会話の頭脳につなぐ方法**：文字は決めた（`fetch` の long polling と端末ごとのトークン。`docs/connection.md`）。トークンは自前の Android アプリだけが端末に残す（`src/state/link.ts`）。Lynx Explorer では残らない。
- **Live2D**：Lynx に canvas / WebGL がまだ無い。Cubism SDK for Native を包むネイティブ要素が要る。それまでは静止画と CSS の動き。
- **しのの絵**：このリポジトリは public なので、絵は git に入れない（`src/assets/art/`、`scripts/art.mjs`）。`shino-icon.jpg`（352px）と `shino-icon-small.jpg`（132px）を置くと、ビルドのときに data URI でバンドルに入る。無ければ頭文字。立ち絵（`Portrait`）はまだ仮。
- **safe area**：`env()` は Lynx で非推奨。自前の Android アプリが globalProps で渡す（`src/state/insets.ts`）。無い所では仮の余白。
