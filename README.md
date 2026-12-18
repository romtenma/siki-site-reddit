# Reddit サイトプラグイン（Siki）

Siki で [Reddit](https://www.reddit.com/) のサブレディットとスレッド（投稿とコメント）を閲覧するためのサイトプラグインです。閲覧専用で、書き込みや投票はできません。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが行うのは、www.reddit.com の JSON（ページの URL に `.json` を付けたもの）の取得だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「Reddit」を導入します。

以前の Siki に内蔵されていた Reddit の対応は、このプラグインに置き換わりました。

## ログイン

Reddit は、ログインしていない読み手に JSON を返しません。スレッドのログインのメニューから「Reddit」を選び、Siki のブラウザで Reddit にログインしてください。ログインした Cookie（`reddit_session`）があれば、ログイン済みと表示されます。プラグインはパスワードや Cookie を扱わず、Siki がログインした Cookie を付けて取得します（以前の内蔵の対応と同じです）。

Reddit に拒否されたとき（HTTP 403 など）や JSON が返らなかったときは、ログインを促すエラーになります。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://www.reddit.com/r/<サブレディット>/`、`…/new/` など | サブレディットの投稿の一覧（板） |
| `https://www.reddit.com/r/<サブレディット>/comments/<投稿>/[<題名>/]` | 投稿のスレッド |
| `…/comments/<投稿>/<題名>/<コメント>/`、`…/comments/<投稿>/comment/<コメント>/` | スレッドの指定したコメント |

`old.reddit.com` や `new.reddit.com` の URL も、`www.reddit.com` の同じページとして扱います。

## 動作

- 一覧はサブレディットの最初の 100 件（Reddit の並び）です。
- スレッドは、投稿を 1 番目のレスにして、コメントを書かれた順に並べます。投稿のレスの本文は、リンク先の URL（動画・ギャラリーはその URL）と本文です。
- Reddit が省いたコメント（「さらにコメントを表示」）は、500 件まで追加で読みます。深い返信の先（「このスレッドの続き」）は読みません。
- コメントには通し番号がないため、Siki の番号（1 から）を振ります。一度保存したレスの番号は変わりません。サイトでコメントが消えても、保存済みのレスと番号はそのまま残り、新しいコメントは後ろに続きます。コメントの id は Siki のレスの id（`postId`）として持ち、レスへのリンクに使います。
- 返信のコメントは、本文の先頭に返信先のレスの番号（`>>3` など）を書きます。Siki のポップアップと返信のツリーがそのまま使えます。
- 投稿者の名前を ID として表示します。引用は `> ` を付けた行で、ネタバレ隠しは `||…||` で表示します。`preview.redd.it` の画像は、以前の内蔵の対応と同じく Reddit のメディアの表示ページの URL にします。
- Reddit には更新の有無を問い合わせる方法がないため、毎回スレッド全体を読みます。保存済みのレスしかなければ「変化なし」として扱います。ロックされた投稿とアーカイブされた投稿は過去ログとして表示します。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。手で書いた小さな JSON を使い、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/reddit-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。プラグインが SDK から使うのは型と `numberPosts`（`@romtenma/siki-site-plugin-sdk/numbering`）だけで、`dist/index.js` には `src/index.ts` のコードとその小さなモジュールだけが入ります。ログインのページ（`siki.login`）を検査できる版の SDK が要ります。

## ライセンス

MIT
