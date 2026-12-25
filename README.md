# しげ旅ルートマップ

旅系YouTuber「しげ旅」の**非公式ファンサイト**。訪問国を世界地図で塗り分け、シリーズ（再生リスト）ごとのルートと動画を見られるようにする。

- ホーム `/` … 世界地図（行った国＝最初に行ったシリーズの色／動画未公開の行った国＝斜線／最新動画の国＝黒い縁取り、しげさんアイコン、直近5か国のルート）、最新の動画、Instagram（プロフィール埋め込み）、シリーズ一覧
- Instagram の到着報告で行ったと分かっていて、YouTube の動画がまだ無い国は、進行中の旅のシリーズの色の斜線で塗る（凡例は「行った国（動画未公開）」）。`src/data/instagram_visits.json` に足す（現在地の国は自動で入る。動画が出たら自動でふつうの塗りになる）
- ホームには「しげさんは今どこ？」（現在地の文字表示）、訪問国リスト、まだ行っていない国の一覧もある
- シリーズ `/series/[id]/` … シリーズの全ルート（訪問順の番号付き）、国をクリックで吹き出し、訪問順の動画リスト
- 国 `/country/[英語名]/` … 動画がある国・地域ごとのページ（日本を除く）。その国の動画をシリーズごとに、訪問時期・滞在地、前後に訪れた国。URL の名前は `src/lib/data.ts` の `countrySlug`（長い正式名の国は `SLUG` で呼び名にする）

## 開発

```sh
npm install
npm run dev      # http://localhost:4321/
npm run build    # dist/ に静的ファイルを出力
npm run preview
npm run check:site   # ビルド済みサイトを実ブラウザ（Chrome）で開き、表示・操作・レイアウトを確認（.check-site/ にスクリーンショット）
```

push 前後の確認手順は `.claude/skills/verify-before-push/SKILL.md` にまとめてある。

Astro（静的出力）＋ d3-geo / world-atlas（Natural Earth 110m）。地図の投影と国境パスはビルド時に計算して SVG に埋め込み、ブラウザ側はズーム・ドラッグ・クリックだけを担当する（`src/scripts/map.ts`）。

## データ

サーバー・DB は持たず、データはすべて `src/data/*.json`（このリポジトリ）に置く。今の `videos.json` / `series.json` / `stops.json` は**サンプル**（動画IDはダミー）で、下の取得スクリプトを実行すると実データに置き換わる。

| ファイル | 書く人 | 内容 |
|---|---|---|
| `playlists.json` | 人 | シリーズにする再生リスト（許可リスト）と地図の色（`color`）。`series: false` の再生リスト（LCC世界一周）はシリーズにせず、訪問国（地図の色）の判定にだけ使う。行った国は最初に行ったシリーズの色で塗る（`low_priority: true` のシリーズ＝ビジネスクラス世界一周編とワールドカップ編は、ほかのシリーズで行っていない国だけ）。ルートとシリーズページはここから作る。訪問国はチャンネルの全動画（国旗のあるもの）から数える |
| `overrides.json` | 人 | 判定の手動修正。`videos.<動画ID>` に `countries`（数字コード）/`cities`/`filmed_at`/`series_id`/`flight`/`exclude`、`series.<id>` に `ended`/`name` |
| `cities.json` | 自動＋人 | 都市の座標キャッシュ（キーは `数字コード:都市名`）。見つからない都市は手で足す |
| `videos.json` | 自動 | 動画。`tally` は概要欄の「しげ旅通算○/195ヶ国」（ヘッダーの国数は最新の動画のこの値。チャンネル開設前の旅行の国も含むので、地図で色が付く国より多い）。`countries` は ISO 3166 数字コード、`episode` は【南米#01】の番号、`filmed_at` はタイトル末尾の撮影期間、`flight` は移動回 |
| `series.json` | 自動 | シリーズ＝再生リスト。期間は撮影時期から。最後の公開から45日以内なら `ended: null`（旅の途中） |
| `stops.json` | 自動 | ルート上の滞在。同じ国・都市が続く動画を1つにまとめる。座標が無ければ国の代表点に置く |
| `site.json` | 人 | チャンネル・Instagram のアカウント。Instagram はプロフィールの公式埋め込み（直近の投稿が自動で更新される）で表示 |
| `recognized_countries.json` | 人 | 国の数え方。日本が国家として承認している国から日本を除いた195か国（しげ旅の「通算○/195ヶ国」と同じ）だけを「○か国」に数える。台湾・香港などの地域は地図に色は付けるが数えない。未承認の国・地域（北朝鮮など）は行っていなければ濃いグレー |
| `countries.json` | 人 | 国名の上書き（無い国は i18n-iso-countries の日本語名） |
| `location.json` | 人 | しげさんの現在地（国単位の推定。当面は管理者が手で更新する。`iso_n3`・`as_of`・`source`・根拠URL）。旅の合間は居場所を出さず `{ "status": "break", "last_trip": { "iso_n3": "826", "month": "2026-12" } }` の形にする（「旅はひと休み中」と直近の旅先を月まで表示し、地図のアイコンは消える） |

### YouTube からの取得

```sh
YOUTUBE_API_KEY=... npm run data:update   # 取得 → src/data を更新、要約を scripts/out/report.md に出力
npm test                                  # タイトル解析のテスト
```

1. `playlists.json` の再生リストごとに `playlistItems.list` で動画IDを取得（公開動画のみ）
2. `videos.list` で タイトル・公開日・長さ・サムネイル を取得
3. タイトルを解析（`scripts/lib/parse-title.ts`）
   - 国：**国旗の絵文字** → ISO alpha-2 → 数字コード（複数国の回は旗が複数。🏴󠁧󠁢󠁳󠁣󠁴󠁿 などイギリスの地方旗はイギリス）。旗が無い回（2020年の東南アジア一周など）は本文の国名から推定し、レポートで確認に回す
   - 都市：先頭の「○○旅」（「34歳ひとり」「乗継」は除く）。飛行機・乗継の回は `flight` にしてルートに載せない
   - 話数：【南米#01】、撮影期間：末尾の「2023年2月3日〜8日」
4. 国が判定できなかった動画・座標が見つからなかった都市はレポートに出るので、`overrides.json` / `cities.json` で直す
5. `extract.reviewed: true` の動画は再取得しても判定を上書きしない。`overrides.json` が最優先
6. 都市の座標は Wikipedia 日本語版（座標が無ければ Wikidata）→ OpenStreetMap Nominatim（1秒1回）の順に調べ、その国の範囲内にあるものだけ `cities.json` にキャッシュ。`--no-geocode` で無効

API の消費は 1回あたり「再生リストのページ数＋動画数/50」ユニット程度（無料枠は1日10,000）。YouTube の規約上、取得データは定期的に再取得して最新に保つ（毎日全件を取り直している）。

### 定期実行

`.github/workflows/update-data.yml` が4時間ごと（JST 2:17・6:17・10:17・14:17・18:17・22:17）に取得し、差分があれば `data/update` ブランチで PR を作る。確認してマージすると Pages が再ビルドされる。必要な設定：

- Settings → Secrets and variables → Actions に `YOUTUBE_API_KEY`
- Settings → Actions → General → 「Allow GitHub Actions to create and approve pull requests」をオン

## 公開（GitHub Pages）

`main` に push すると `.github/workflows/deploy.yml` がビルドして GitHub Pages（独自ドメイン https://r-u-all-traveling.com/ ）に公開する。リポジトリの Settings → Pages → Source を **GitHub Actions** にしておくこと。

`astro.config.mjs` は独自ドメインの直下（`base: '/'`）でビルドする。github.io のサブパスで出す場合は `SITE_URL=https://yutafujii0.github.io BASE_PATH=/shigetabi-map` でビルドする。

## SEO・OGP

- ページごとの `<title>`・description・canonical・OGP（`public/og.png`）・JSON-LD（WebSite／シリーズ一覧／パンくず／動画一覧）は `src/layouts/Base.astro` と各ページで出している
- `sitemap-index.xml` は `@astrojs/sitemap` がビルド時に作る。`public/robots.txt` から参照
- OGP 画像は地図の見た目を変えたら作り直す（画像に数字は入れていない）
- 検索語に合わせた入口：「しげ旅 ＋国名」は国ページ、「しげ旅 今どこ」はホームの現在地、「しげ旅 行ってない国」はホームのまだ行っていない国の一覧

## Lighthouse（CI）

`.github/workflows/lighthouse.yml` が PR と `main` への push のたびに、ビルドしたサイト（ホーム・アジア編・北海道編）を Lighthouse で3回ずつ計測する。基準（`lighthouserc.json`）：パフォーマンス 80・アクセシビリティ 95・SEO 95 を下回ったら失敗、ベストプラクティスは警告のみ（Instagram の埋め込みが Cookie の警告を出すため）。レポートは Actions の Artifacts（lighthouse-report）に保存される。

パフォーマンスのための工夫：シリーズカードのミニ地図はビルド時に SVG 画像（`/minimaps/<id>.svg`）として書き出して遅延読み込み、国旗は使うものだけを画像で遅延読み込み、CSS は HTML に埋め込み、Web フォントと Instagram の埋め込みは描画を止めないよう後から読み込む、最新の動画のサムネイル（LCP）は先読みする。

## 注意

- 非公式ファンサイトであることをヘッダーとフッターに明記している。公開前に本人（運営）へ一声かけるのが望ましい
- 現在地は国単位の推定のみ。根拠と基準日時をアイコンのツールチップに出す
- YouTube API で取得したデータは規約上、定期的に再取得して最新に保つ
