# The Memo iOS 版 — 仕組みとワークフロー(AI 向けの引き継ぎ)

このファイルは、別の AI がこのプロジェクトを引き継いで作業するための要点です。
細かい変更の歴史は `README.md` の末尾(v7〜v40 の箇条書き)にあります。
**詳しい引き継ぎ一式(手順・注意点・テスト用スクリプト)は `C:\Users\Verna\Desktop\TheMemo_iOS_引き継ぎ\` にあります。まず `00_最初に読む.md` から。**

---

## 1. 何を作っているか

- Android アプリ「The Memo」(社内名 WalkMemo)の **iPhone / iPad 版**です。
- ネイティブアプリではなく **PWA(ホーム画面に追加して使う Web アプリ)** です。App Store は使いません。
- 主な利用者・端末: **iPad mini の縦画面(幅 744pt)**。日本語とピンインの IME で入力します。
- 機能: 日々の投稿(SNS のタイムライン風)、日記(1日1つ)、気分、カレンダー、ブロックエディタ、
  To-do リスト(繰り返しあり)、タグ、AI コメント(Gemini API)、バックアップ。

## 2. 仕組み(アーキテクチャ)

| 項目 | 内容 |
|---|---|
| ビルド | **なし**。ファイルをそのまま配信する(npm も bundler も使わない) |
| UI | Preact + htm(`vendor/preact-htm.js` に同梱)。JSX ではなく `` html`...` `` で書く。Fragment は無い |
| 配信 | **GitHub Pages**: `https://nero9635.github.io/TheMemoWeb/` |
| オフライン | `sw.js`(Service Worker)が全ファイルを端末に置く |
| 保存 | 端末の **IndexedDB**(`js/db.js`。`memos`・`images`・`kv` の 3 つの入れ物) |
| iOS 向け設定 | `index.html` の viewport / `apple-mobile-web-app-*` メタ、`manifest.webmanifest`、`icons/` |

### ファイルの役割(`js/`)

- `app.js` — 起動、画面の切り替え、テーマ・文字サイズなどの CSS 変数、Service Worker の登録
- `store.js` — **状態とデータの中心**(`state`、メモの追加・更新、日記、気分、To-do、控え=スナップショット)。
  画面は `S.subscribe` で変化を受け取る
- `db.js` — IndexedDB の読み書き
- `home.js` — ホーム(週・月カレンダー、タイムライン、日記カード、下の入力欄)
- `detail.js` — メモ・日記の画面(編集モード/閲覧モード、下の道具、フォーマットのパネル)
- `editor.js` — **ブロックエディタ**(いちばん壊れやすい。下の「守ること」を必ず読む)
- `todo.js` — To-do リスト(リスト、シート、カレンダーの輪)
- `settings.js` — 設定・人物(AI)・検索・ゴミ箱・タグ
- `backup.js` — zip のバックアップ(**Android 版と同じ形式**)
- `ai.js` — Gemini API
- `i18n.js` — 画面の言葉(英・日・中の 3 つ。新しい文言は必ず 3 つとも足す)
- `ui.js` / `icons.js` / `util.js` — 共通の部品・線のアイコン・日付などの小道具

### データの形(Android 版と共通)

- メモ: `{ id, title, body, blocks[], tags[], createdAt, updatedAt, allDay(日記なら true), mood, starred, deletedAt, ... }`
- ブロック: `{ id, type, text, checked, image, comment, rich?, align? }`
- iOS 版で足した項目(Android 版は知らない項目を無視するので、足すのは安全):
  `rich`(太字などの HTML)、`align`、`todos`(その日の To-do)など
- 繰り返す To-do はメモとは別に `state.todoLists`(IndexedDB の `kv` に `todoLists`、バックアップでは `todo_lists.json`)

## 3. 守ること(過去に壊れた所)

1. **エディタは v21 の作りが基準**です。書ける面(`.ce`、`contentEditable='true'`)は 1 つで、中に行(`div.blk`)が並ぶ形です。
   - `beforeinput` で止めて自分で組み替えるのは、**Return(`insertParagraph`)と行頭の Backspace だけ**です。
   - **`contenteditable="plaintext-only"` は絶対に使わない。** 2 回試して、2 回とも iOS の変換入力が壊れました。
   - **変換中(composition 中)は DOM もカーソルも触らない。** 整えるのは `compositionend` の後です。
   - 新しい機能は入力の流れの外に足します(別のボタン・別の入力欄・別の層)。
2. **ファイルを変えたら `sw.js` の `VERSION` を必ず上げる**(例: `thememo-v40` → `thememo-v41`)。
   上げないと、iPad に古いファイルが残ります。新しい JS ファイルを作った時は `FILES` にも足します。
3. 改行は LF にそろえてあります。パッチは完全一致で当て、当たらなければ止めます。
   ファイルの中には `' '` のような見えない文字もあります。
4. **利用者の Gemini API キーを入力・表示・書き出ししない。** テストで「API キーを含める」を選ばない。
5. 利用者の端末やプレビューのデータを消さない。消すのは、自分で作ったテスト用のものだけです。
   見覚えのないデータは消さずに残します。
6. 利用者の優先順位: **IME で入力してもバグがないこと > Notion らしい動き > Apple らしい見た目 > 利用者の好み。** 古いやり方にこだわらない。

## 4. ワークフロー

### (1) 直す・足す

- コードを書き換えます。小さく、入力の流れには触れずに。
- 構文チェック(`node --check` は ES module だと当てにならないので、これを使う):

```bash
node -e "let s=require('fs').readFileSync('js/editor.js','utf8').replace(/^\s*import[^;]+;/gm,'').replace(/^export (default )?/gm,''); new Function(s); console.log('ok')"
```

- `sw.js` の `VERSION` を上げ、`README.md` の末尾に 1 行のメモを足します。

### (2) プレビューで確かめる

- 開発用サーバー: `.claude/launch.json` の `thememo-web`(`python -m http.server 8765`)。
- 古いファイルが残りやすいので、毎回これをしてから読み込み直します: Service Worker を外す → caches を消す → `fetch(..., {cache:'reload'})`。
  そのあと**新しいタブ**で開きます。読み込まれたファイルの大きさ(`performance.getEntriesByType('resource')` の `decodedBodySize`)を、ディスク上の大きさと比べると確実です。
- 画面の大きさ: 744×1133(iPad mini 縦)。ライトとダークの両方を見ます。
- iPad の入力のまねをする時は、`beforeinput` を発行し、止められなかった時だけ `document.execCommand` で文字を入れます。
- 確認すること:
  - 打つ・Return・箇条書き・変換入力が今まで通り動く(回帰)
  - 新しいタブでコンソールにエラーが出ない
  - 作ったテスト用のデータを片付けた
- **限界:** プレビューは Chrome なので、iPad の IME の細かい動きまでは再現できません。最終確認は利用者の iPad です。

### (3) 公開する(これは利用者がする)

1. 利用者が **GitHub Desktop** で **Commit to main** → **Push origin**(AI は push しない)
2. GitHub Pages に数分で反映される
3. iPad でアプリを完全に閉じて開き直す
4. 設定の一番下が **Version vNN**(`sw.js` の `VERSION`)になっていることを確かめる

### (4) 報告する

利用者には日本語で、短く報告します。
- 何を直したか・原因(推測なら推測と書く)
- 何を確かめたか(試していないことは、試していないと書く)
- iPad に反映する手順と、確かめる Version 番号

## 5. ネイティブ化について(まだしていない)

- iOS のキーボードの上にある B/U ボタンなどは、PWA からは消せません。消すにはネイティブアプリにする必要があります。
- 将来ネイティブにするなら、Capacitor などで今の Web のコードを包むのが近道です。
- 今はアプリの中に B ボタン(B/I/U)を用意して、その代わりにしています。
