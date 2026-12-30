# あわいの郵便受け

二十四節気ごとに（約15日に一度）、問いと写真がひとつ届く、静かなウェブアプリ（PWA）。

- 便りは `letters.json` に入っています（`date` が来た日からあらわれます）
- 写真は `img/` に置き、`letters.json` の `img` に `img/ファイル名` と書きます
- もとの原稿は Notion「あわいの郵便受け 便り」
- `date` は節気の日、`when` は節気の名前（例：立春）にします

## お知らせ

節気の朝8時ごろに「〇〇のおたよりが届いています」とスマホへ知らせます。

- 送る仕組みは `worker/index.mjs`（Cloudflare Workers、設定は `wrangler.toml`）。その日の `letters.json` に便りがあるときだけ送ります
- しまうのはブラウザが出す宛先（URLと暗号の鍵）だけで、名前やメールアドレスは受け取りません
- `index.html` の `PUSH` に、置いた場所のURLと鍵を入れるとボタンがあらわれます
- 確かめ：`node worker/test.mjs`
