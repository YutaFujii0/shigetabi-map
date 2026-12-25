// データの読み込みと派生値の計算。データはすべてリポジトリ内の src/data/*.json に置く（サーバー・DB は持たない）。
// 定期バッチ（クローラー）はこの JSON を更新して PR を出し、マージ → 再ビルドで反映する
import countries from 'i18n-iso-countries';
import ja from 'i18n-iso-countries/langs/ja.json';
import en from 'i18n-iso-countries/langs/en.json';
import seriesJson from '../data/series.json';
import videosJson from '../data/videos.json';
import stopsJson from '../data/stops.json';
import countriesJson from '../data/countries.json';
import locationJson from '../data/location.json';
import siteJson from '../data/site.json';
import recognizedJson from '../data/recognized_countries.json';
import instagramJson from '../data/instagram_visits.json';
import { COUNTRY_SHAPES, countryCenter, project, type Pt } from './geo';

countries.registerLocale(ja);
countries.registerLocale(en);

export type Series = {
  id: string;
  name: string;
  playlist_title: string;
  order: number;
  started: string;
  ended: string | null;
  playlist_id: string;
  /** 地図の色（playlists.json で指定） */
  color?: string;
  /** travel（旅のシリーズ）／worldcup（ワールドカップ編）／japan（日本国内編） */
  group?: 'travel' | 'worldcup' | 'japan';
  /** 地図の国の色を決めるときの優先度を下げる（ほかのシリーズでも行った国はそちらの色にする） */
  low_priority?: boolean;
};
export type Video = {
  video_id: string;
  title: string;
  published_at: string;
  duration: string;
  /** シリーズ（再生リスト）に入っていない動画は null。訪問国の判定にだけ使う */
  series_id: string | null;
  /** 3分以下の短い動画（ショート） */
  short?: boolean;
  /** 概要欄の「しげ旅通算○/195ヶ国」の○ */
  tally?: number;
  episode?: number | null;
  countries: string[];
  cities: string[];
  filmed_at?: { from: string; to: string } | null;
  /** 飛行機・乗継などの移動回（ルートには載せない） */
  flight?: boolean;
  thumbnail?: string;
  extract: { method: 'title' | 'llm' | 'manual' | 'unresolved'; confidence: number; reviewed: boolean };
};
export type Stop = {
  series_id: string;
  seq: number;
  iso_n3: string;
  city: string | null;
  /** 都市の座標が無いときは国の代表点に置く */
  lat: number | null;
  lng: number | null;
  arrived: string | null;
  departed: string | null;
  video_ids: string[];
};
export type Location = { iso_n3: string; as_of: string; source: 'instagram' | 'manual'; evidence_url?: string };
/** ひと休み中：居場所は出さず、直近の旅先を月まで（例：2026-12）で出す */
export type Break = { status: 'break'; last_trip: { iso_n3: string; month: string } };

export const site = siteJson;
export const allSeries = (seriesJson as Series[]).slice().sort((a, b) => a.order - b.order);
export const videos = (videosJson as Video[]).slice().sort((a, b) => a.published_at.localeCompare(b.published_at));
const locationData = locationJson as Location | Break;
/** 旅先にいるときの現在地。ひと休み中は null */
export const location = 'status' in locationData ? null : locationData;
/** ひと休み中に出す直近の旅先。旅の途中は null */
export const lastTrip = 'status' in locationData ? locationData.last_trip : null;

const seriesById = new Map(allSeries.map((s) => [s.id, s]));
export const getSeries = (id: string) => seriesById.get(id)!;
export const travelSeries = allSeries.filter((s) => (s.group ?? 'travel') === 'travel');
export const worldcupSeries = allSeries.filter((s) => s.group === 'worldcup');
export const japanSeries = allSeries.filter((s) => s.group === 'japan');
/** 日本（ISO 392）。訪問国には数えず、地図では金色で特別扱いする */
export const JAPAN = '392';
/** 旅のシリーズのシーズン番号（始まった順）。ワールドカップ編は undefined */
export const seasonOf = (id: string) => {
  const i = travelSeries.findIndex((s) => s.id === id);
  return i >= 0 ? i + 1 : undefined;
};
/** 同じグループ（旅のシリーズ／ワールドカップ編）のシリーズ */
export const seriesInGroup = (s: Series) => (s.group === 'worldcup' ? worldcupSeries : s.group === 'japan' ? japanSeries : travelSeries);
/** シリーズの色。playlists.json で指定が無ければ順番に割り当てる */
const FALLBACK = ['#8B5CF6', '#EF4444', '#3B82F6', '#14B8A6', '#EC4899', '#0EA5E9', '#F59E0B', '#7CB518', '#C2410C'];
export const seriesColor = (id: string) => seriesById.get(id)?.color ?? FALLBACK[allSeries.findIndex((s) => s.id === id) % FALLBACK.length];
const videoById = new Map(videos.map((v) => [v.video_id, v]));

/* ---------- 国 ---------- */
const override = new Map(countriesJson.map((c) => [c.iso_n3, c]));
const shapeName = new Map(COUNTRY_SHAPES.map((c) => [c.id, c.nameEn]));
export function countryName(iso: string): string {
  const o = override.get(iso);
  if (o) return o.name_ja;
  const a2 = countries.numericToAlpha2(iso);
  return (a2 && countries.getName(a2, 'ja', { select: 'alias' })) || shapeName.get(iso) || iso;
}
export function countryA2(iso: string): string | undefined {
  return override.get(iso)?.iso_a2 ?? countries.numericToAlpha2(iso);
}

/* ---------- ルート（stops） ---------- */
export type RouteStop = Stop & Pt & { name: string; videos: Video[] };
// 全体の順番は撮影時期（arrived）で決める。シリーズは何年にもまたがることがあるので series.order では並べない
export const stops: RouteStop[] = (stopsJson as Stop[])
  .slice()
  .sort((a, b) => (a.arrived ?? '').localeCompare(b.arrived ?? '') || a.seq - b.seq)
  .flatMap((s) => {
    // 110m の地図に無い小さな国で都市の座標も無いものは、地図には載せられないので除く
    const pos = s.lat != null && s.lng != null ? project(s.lng, s.lat) : countryCenter(s.iso_n3);
    if (!pos) return [];
    const vs = s.video_ids.map((id) => videoById.get(id)).filter((v): v is Video => !!v);
    return vs.length ? [{ ...s, ...pos, name: countryName(s.iso_n3), videos: vs }] : [];
  });
export const seriesStops = (id: string) => stops.filter((s) => s.series_id === id).sort((a, b) => a.seq - b.seq);
/**
 * 2つの滞在の間をルートの線でつなぐか。シリーズが変わる所や、撮影の間が1週間より空く所は
 * いったん日本に帰っている（別の旅）ので線を引かない（オセアニア編 → アフリカ編、エジプト → W杯 → ミラノ など）
 */
const GAP_DAYS = 7;
export function connected(a: RouteStop, b: RouteStop): boolean {
  if (a.series_id !== b.series_id) return false;
  // 撮影日がタイトルに無い動画（2020年の東南アジア一周など）は日付が公開日なので、間隔では判断しない
  if (!a.videos.at(-1)?.filmed_at || !b.videos[0]?.filmed_at) return true;
  const end = a.departed ?? a.arrived, start = b.arrived;
  if (!end || !start) return true;
  return (Date.parse(start) - Date.parse(end)) / 864e5 <= GAP_DAYS;
}
/** 直近5か国ぶんの滞在（同じ国の別の都市は1か国と数える） */
export const recentStops = (() => {
  // 日本国内編の滞在は「直近5か国」に入れない
  const abroad = stops.filter((s) => s.iso_n3 !== JAPAN);
  const isos = new Set<string>();
  let i = abroad.length;
  while (i > 0 && (isos.size < 5 || isos.has(abroad[i - 1].iso_n3))) isos.add(abroad[--i].iso_n3);
  return abroad.slice(i);
})();

/* ---------- 国の数え方 ---------- */
// 「○か国」は日本が国家として承認している国から日本を除いた195か国だけを数える（しげ旅の「通算○/195ヶ国」と同じ）。台湾・香港などの地域は地図には色を付けるが数えない
export const RECOGNIZED = new Set(recognizedJson.alpha2.map((a2) => countries.alpha2ToNumeric(a2)!));
export const UNRECOGNIZED_STATES = new Set(recognizedJson.unrecognized_states.iso_n3);
export const isCountry = (iso: string) => RECOGNIZED.has(iso);
export const countCountries = (isos: Iterable<string>) => new Set([...isos].filter(isCountry)).size;

/* ---------- 地図の色 ---------- */
// 行った国 ＝ 動画が公開されている国・地域
export const visited = new Set(videos.flatMap((v) => v.countries));
/** 動画がある国の数（地図で色が付く国） */
export const countriesWithVideos = countCountries(visited);
/**
 * 「○か国 訪問」の数。最新の動画（撮影順）の概要欄に書かれた「しげ旅通算○/195ヶ国」を使う。
 * チャンネル開設前の旅行で行った国も含むため、動画がある国の数より多い
 */
const filmedAt = (v: Video) => v.filmed_at?.from ?? v.published_at.slice(0, 10);
export const officialTally = videos.filter((v) => v.tally != null).sort((a, b) => filmedAt(a).localeCompare(filmedAt(b))).at(-1)?.tally;
export const visitedCountryCount = officialTally ?? countriesWithVideos;
// 最新の動画はショートを除いた中から選ぶ
export const latestVideo = videos.findLast((v) => !v.short) ?? videos.at(-1)!;
export const latestCountries = new Set(latestVideo.countries);

export const videosByCountry = (iso: string) => videos.filter((v) => v.countries.includes(iso)).reverse();
export const videosOfSeries = (id: string) => videos.filter((v) => v.series_id === id);
/** その国を一番最近訪れた滞在 */
export const lastStopIn = (iso: string) => stops.findLast((s) => s.iso_n3 === iso);
export const seriesOfCountry = (iso: string) =>
  [...new Set(videosByCountry(iso).map((v) => v.series_id))].filter((id): id is string => !!id).map(getSeries);

/* ---------- 現在地（推定） ---------- */
export const currentPos = location ? countryCenter(location.iso_n3) : undefined;

/* ---------- 表示用 ---------- */
export const ym = (d: string | null | undefined) => (d ? d.slice(0, 7).replace('-', '.') : '');
export const ymd = (d: string) => d.slice(0, 10).replaceAll('-', '.');
export function duration(iso: string): string {
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return '';
  const [h, mi, s] = [m[1], m[2], m[3]].map((x) => Number(x ?? 0));
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(mi).padStart(2, '0')}:${ss}` : `${mi}:${ss}`;
}
export const youtubeUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
export const seriesPeriod = (s: Series) => `${ym(s.started)} – ${s.ended ? ym(s.ended) : '旅の途中'}`;

export function seriesSummary(s: Series) {
  const st = seriesStops(s.id);
  const vs = videosOfSeries(s.id);
  const inStops = new Set(st.flatMap((x) => x.video_ids));
  return {
    stops: st,
    /** ルートに載らない動画（移動回・複数国の総集編など） */
    others: vs.filter((v) => !inStops.has(v.video_id)),
    countryCount: countCountries(vs.flatMap((v) => v.countries)),
    videoCount: vs.length,
    countryNames: st.map((x) => x.name).filter((n, i, a) => n !== a[i - 1]),
  };
}

/** タイトル中の国旗絵文字（Windows では文字で出る）を分解して、国旗 SVG に置き換えられるようにする */
export function titleParts(title: string): ({ text: string } | { flag: string })[] {
  const parts: ({ text: string } | { flag: string })[] = [];
  const re = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;
  let last = 0;
  for (const m of title.matchAll(re)) {
    if (m.index > last) parts.push({ text: title.slice(last, m.index) });
    const a2 = [m[1], m[2]].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join('');
    parts.push({ flag: a2.toLowerCase() });
    last = m.index + m[0].length;
  }
  if (last < title.length) parts.push({ text: title.slice(last) });
  return parts;
}

/** 動画がある国・地域を、初めて動画に出た撮影時期の順に並べたもの（ホームの訪問国一覧用） */
export const visitedList = (() => {
  const first = new Map<string, Video>();
  for (const v of videos.slice().sort((a, b) => filmedAt(a).localeCompare(filmedAt(b)))) for (const iso of v.countries) if (!first.has(iso)) first.set(iso, v);
  first.delete(JAPAN);
  return [...first.entries()].map(([iso, v]) => ({ iso, name: countryName(iso), since: filmedAt(v), isCountry: isCountry(iso), series: seriesOfCountry(iso) }));
})();

/** その国・地域に初めて行ったシリーズ（色分け用）。シリーズ外の動画しか無い国は undefined */
// 優先度の低いシリーズ（ビジネスクラス世界一周編など）は、ほかのシリーズで行っていない国だけに使う
const firstSeries = new Map<string, string>();
const firstLow = new Map<string, string>();
for (const v of videos.slice().sort((a, b) => filmedAt(a).localeCompare(filmedAt(b)))) {
  if (!v.series_id) continue;
  const map = seriesById.get(v.series_id)?.low_priority ? firstLow : firstSeries;
  for (const iso of v.countries) if (!map.has(iso)) map.set(iso, v.series_id);
}
for (const [iso, id] of firstLow) if (!firstSeries.has(iso)) firstSeries.set(iso, id);
export const firstSeriesOf = (iso: string) => firstSeries.get(iso);
/** そのシリーズの動画に出てくる国・地域 */
export const countriesOfSeries = (id: string) => new Set(videosOfSeries(id).flatMap((v) => v.countries));

/* ---------- 国ごとのページ（/country/<英語名>/） ---------- */
const slugify = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** 国ページの URL の名前。英語名から作る（例：tunisia, united-states-of-america） */
// 英語の正式名が長い・政治的な表記になる国は、ふだんの呼び名にする
const SLUG: Record<string, string> = {
  US: 'united-states', CN: 'china', TW: 'taiwan', LA: 'laos', MD: 'moldova', VA: 'vatican', MK: 'north-macedonia',
  FM: 'micronesia', BN: 'brunei', SX: 'sint-maarten', KR: 'south-korea', KP: 'north-korea', RU: 'russia', IR: 'iran', SY: 'syria',
  VN: 'vietnam', BO: 'bolivia', VE: 'venezuela', TZ: 'tanzania', CD: 'dr-congo', CG: 'congo', PS: 'palestine', CZ: 'czechia',
};
export function countrySlug(iso: string): string {
  const a2 = countryA2(iso);
  if (a2 && SLUG[a2]) return SLUG[a2];
  return slugify((a2 && countries.getName(a2, 'en')) || shapeName.get(iso) || iso) || iso;
}
/** 国ページを作る国・地域（動画がある所。日本は日本国内編のシリーズがあるので除く） */
export const countryPages = visitedList.map((c) => ({ ...c, slug: countrySlug(c.iso) }));
const pageByIso = new Map(countryPages.map((c) => [c.iso, c]));
export const hasCountryPage = (iso: string) => pageByIso.has(iso);
export const countryPath = (iso: string) => (pageByIso.has(iso) ? `country/${pageByIso.get(iso)!.slug}/` : undefined);
/** その国の滞在（撮影時期の順） */
export const stopsIn = (iso: string) => stops.filter((s) => s.iso_n3 === iso);

/** 日本が承認している国（日本を除く195か国）のうち、まだ動画に出てこない国（五十音順） */
export const unvisitedCountries = [...RECOGNIZED]
  .filter((iso) => !visited.has(iso))
  .map((iso) => ({ iso, name: countryName(iso) }))
  .sort((a, b) => a.name.localeCompare(b.name, 'ja'));

/* ---------- Instagram で行ったと分かっていて、動画はまだの国 ---------- */
export type PendingVisit = { iso_n3: string; arrived: string; city?: string; series_id: string | null };
// 色は今進行中の旅のシリーズ（無ければ一番新しい旅のシリーズ）
const ongoing = travelSeries.findLast((s) => !s.ended) ?? travelSeries.at(-1);
const pendingList: PendingVisit[] = [
  ...(instagramJson.visits as { iso_n3: string; arrived: string; city?: string; series_id?: string }[]),
  ...(location ? [{ iso_n3: location.iso_n3, arrived: location.as_of.slice(0, 10) }] : []),
  ...(lastTrip ? [{ iso_n3: lastTrip.iso_n3, arrived: lastTrip.month }] : []),
]
  .map((v) => ({ series_id: ongoing?.id ?? null, ...v }) as PendingVisit)
  .filter((v) => v.iso_n3 !== JAPAN && !visited.has(v.iso_n3));
/** 国 → 動画がまだの訪問（同じ国が複数あれば最初の到着） */
export const pendingVisits = new Map<string, PendingVisit>();
for (const v of pendingList.sort((a, b) => a.arrived.localeCompare(b.arrived))) if (!pendingVisits.has(v.iso_n3)) pendingVisits.set(v.iso_n3, v);
