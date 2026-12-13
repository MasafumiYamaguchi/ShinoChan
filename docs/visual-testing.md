# 表示の正しさの確かめ方

三段で確かめる。速いものから順に。

| 段 | 何を見る | いつ回す | 道具 |
|---|---|---|---|
| 1. lint | Lynx が無視する CSS、Lynx で崩れる書き方 | いつも（`npm run check`） | `scripts/lint-lynx.mjs` |
| 2. 配置の数値比較 | 各要素の位置と大きさを、デザインのモックと突き合わせる | 画面を作った・直したとき | 実機の layout probe ＋ `scripts/compare-layout.mjs` |
| 3. スクショ | 色・角丸・影・書体など、矩形に出ないもの。合わせた後の崩れ | 画面ごとの節目 | Maestro（`takeScreenshot` / `assertScreenshot`） |

## 1. lint（`npm run lint:lynx`）

- 標準の CSS プロパティを、Lynx の encoder（`@lynx-js/tasm`）の文字列表と突き合わせる。標準にあって表に無いもの（`backdrop-filter`、`word-wrap` など）は、Lynx が黙って捨てるので error にする。表には CSS 以外の語も入っているので、片方向の検査（表にあっても対応しているとは限らない）。
- ハマりどころ: absolute で left と right（top と bottom）だけ書いて幅（高さ）が無い、`font-weight`（太さは `ShinoRounded-<太さ>` の書体で選ぶ）、`env()`、inline style の `calc()`。

## 2. 配置の数値比較

- アプリ側: 開発用ビルド（`npm run dev`）だけで動く。`probe('名前')` を付けた要素は、Lynx の `layoutchange` で動いたことを知らせる（この位置は親に対する値なので使わない）。場面（画面＋開いているシート）が 800ms 落ち着くと、各要素の `boundingClientRect`（LynxView に対する位置、transform 込み）を読んで dev サーバーへ送り、`.probe/<場面>.json` に書く。本番ビルドにもコードは残るが、送り先が空なので何もしない。止めるときは `SHINOCHAN_PROBE=0`。
- デザイン側: `npm run design:layout` がモック（`design/source/`、公開しない。デザインシステムの見本と、承認された画面案の `screens/`）を、アプリと同じ書体（`src/assets/fonts`、`ShinoRounded-<太さ>` の名前でも）を埋め込んで Edge で開き、書体が読めなければ止まる。同じ名前の要素を測って `design/layout/<場面>.json` に書く。名前と、モックのどの要素かの対応は `design/probe-map.json`。
- 比べる: `npm run layout:compare`。電話とモック（360×760）は大きさが違うので、各要素はモックでの留まり方で比べる。横は両端・中央・左・右、縦は上（既定）・下・両端・中央（`probe-map.json` の `anchor`）。中央に寄せた組の中の要素は `centerX`（中央からのずれで比べる）、画面に合わせて幅が変わる要素（% の最大幅、`flex: 1` のタイル）は `fluid`（幅を比べない）に、左の端だけで留まる要素（しのの吹き出し）は `left` に書く。シートとドロワーの中身は、その入れ物を枠にして同じ決まりで比べる。入れ物そのものは大きさで比べ、`anchor` の `bottom` に書いた入れ物（下からのシート）は画面の下からの距離も比べる。モックの無い場面は、`rhythm` に書いた要素の間隔をモックの間隔と比べる（`chat+thread`: 3 往復の見本を出し、メッセージ同士の間隔が最初の2つと同じ 18 か）。差は `.probe/report.md` にも出る。
- スマホ無しで: `node scripts/web-shots.mjs`（`npm run shots`）は、Lynx の Web 版でアプリを組んで Edge で描き、場面ごとのスクショを `.maestro-out/web/`、計測を `.probe/web/` に置く。`node scripts/compare-layout.mjs --web` で比べる。実機の前の下見で、入力欄・キーボード・文字の幅は実機で見る。
- 状態バー: 上は状態バーの下から測る。モックは 44、アプリは上のバーの位置から出す（アプリの値は host が safe area を渡すまでの仮）。各場面の見出しに両方を出す。上のバーそのものの縦のずれは、この作りでは見えない。
- 限界: `middle` は画面の中央と比べるので、下の要素が伸びると、中央に置いた要素にも半分の差が連鎖して出る。差は大きいもの、下のものから直す。
- dev サーバーの受け口（`/__probe`）は、dev サーバーに届く人なら誰でも `.probe/` を書ける（比べる元が汚れるだけ）。

## 3. Maestro

- 電話を adb でつなぐ（USB デバッグかワイヤレスデバッグ）。Maestro は `.tools/maestro-<版>/`（git 対象外、分析の送信は切る）。
- `npm run dev` を起動してから:
  - `npm run e2e:tour`: 場面ごとに Lynx Explorer で開発用ビルドを開き直してスクショを撮る。スクショは `.maestro-out/shots/`。回っている間に 2. の計測も済む。
    - 開き方: `lynx://open?url=<bundle の URL>&scene=<場面>`。開発用ビルドは URL の `scene`（Explorer が `lynx.__globalProps` に渡す）を読んで、その画面とシートを開く（`src/dev/startScene.ts`。会話の各場合は `src/dev/samples.ts` の止まった見本）。`&dark=1` でダーク。Lynx のアクセシビリティのラベルは Maestro から見えないので、ボタンを押して回らない。
    - 待ちは固定（初回 9 秒、以後 5 秒）。動いている絵（考え中の点など）がある画面は、スクショの比較が揺れやすい。
  - `npm run e2e:baseline`: そのスクショを、正しいと認めた見た目として `.maestro/baseline/` に置く（デザインに合わせ込んでから）。状態バー（通知・時刻）が写るので、git に入れない（`.gitignore`）。
  - `npm run e2e:visual`: もう一度回って、基準と比べる。崩れたら落ちて差分の画像が出る。

## 流れ

1. 画面を書く。`npm run check`（lint まで）と `npm test`。
2. 節目で `npm run e2e:tour` → `npm run layout:compare` で差を直す。色や影はスクショで見る。
3. 合ったら `npm run e2e:baseline`。以後は `npm run e2e:visual` で崩れを見張る。
