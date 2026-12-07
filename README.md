# fluxer-clone

Discord チャンネルのメッセージ履歴を **Fluxer** に複製するツールと、Fluxer Bot の検証記録。
既存の Discord アーカイブBot (discord-to-x-video) の Fluxer 移植作業から生まれた。

## ファイル

| ファイル | 内容 |
|---|---|
| `poc-bot.js` | Fluxer Bot の最小 PoC。`!ping` で pong、`!file` で添付テスト、`!big` でサイズ上限テスト |
| `clone.js` | Discord → Fluxer 複製本体 (1チャンネル、再開対応、重複防止つき) |
| `count.js` | Discord チャンネルの総メッセージ数を数える (読み取り専用) |
| `package.json` | PoC 用 (@discordjs/core など)。clone.js / count.js は依存なし |

## セットアップ (Windows)

```powershell
npm.cmd install   # PoC を使う場合のみ
$env:FLUXER_BOT_TOKEN = "..."
$env:DISCORD_BOT_TOKEN = "..."
$env:DISCORD_SOURCE_CHANNEL_ID = "..."
$env:FLUXER_TARGET_CHANNEL_ID = "..."
$env:CLONE_LIMIT = "100"
node clone.js
```

- トークンは環境変数でのみ渡す。コード・state・ログに含めない。
- `clone-state.json` に複製済みIDが記録される。中断しても同じコマンドで再開でき、二重投稿にならない。
- 先チャンネルを変える時は `clone-state.json` を削除してから実行する。

## 実測で分かった Fluxer の仕様 (2026-12-07)

- REST: `https://api.fluxer.app/v1`、Gateway: `wss://gateway.fluxer.app/?v=1&encoding=json`
- 認証: `Authorization: Bot <token>`。Gateway の Intents は無し (`intents: 0`)
- スラッシュコマンドは無いので、Bot への命令は `!ping` のようなプレフィックス形式
- **添付上限: 20MB OK / 50MB は 413**。安全ラインは 20MB (このツールの上限設定)
- **MessageFlags が Discord と違う**:
  - 埋め込み抑制 (SuppressEmbeds) = **4** (Discord は 4096)
  - 通知抑制 (SuppressNotifications) = **4096**
- 添付には有効期限表示がある (例: 2029年)
- 画像は通常プレビュー表示される (極小画像はファイル枠になることがある)
- 大きいファイルのアップロードがタイムアウト気味になると REST ライブラリが再試行して
  二重投稿になることがある → clone.js は 429 以外で自動リトライしない設計
- Bot に必要な権限: チャンネルを表示 / チャンネルを管理 / メッセージを送信 /
  メッセージを管理 / ファイルを添付 / リンクを埋め込む / メッセージ履歴を読む

## clone.js の複製形式

- 本文そのまま (投稿者名・日時のヘッダーなし)
- 埋め込み抑制フラグ (flags: 4) でリンクカードを出さない
- 添付は 1ファイル 20MB まで再アップロード、超過分は元リンクを注記
- 1投稿の添付合計が 18MB を超える場合は複数投稿に自動分割する
  (例: 9MB x 10ファイルの投稿は約5投稿になる。9MB x 10 = 90MB を1回で送ると
  413 / fetch failed になり保存されない)
- 中断時は塊 (chunk) 単位で state に記録されるので、再実行で投稿済みの塊は二重にならない
- 投稿間隔 1.2 秒、429 の時は retry_after に従う

## 添付の有効期限 (Fluxer の仕様)

- 添付はサイズで期限が決まる: 5MB 以下は約3年、大きいほど短い (500MB近いと約14日)
- 残り30日以下でメッセージが表示されると、その時点から30日に延長される
- 期限切れの添付は CDN / ストレージから削除される
- Plutonium でも期限は変わらない。「保存済みメディア」 (無料50件 / 有料500件) だけ無期限
- つまり Fluxer 側の複製は永続アーカイブではない。原本は Discord 側に残す前提
