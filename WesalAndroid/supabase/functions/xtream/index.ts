// Xtream Codes-compatible gateway over the WESAL TV master playlist.
//
// Players point their Xtream "server URL" at
//   https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream
// and then call player_api.php / get.php / live|movie|series stream
// paths exactly as they would against a real Xtream panel. Auth data
// (username -> sha256(password), expiry, status) lives in a JSON
// registry on GitHub; the channel/VOD catalogue is the master M3U.
// Both upstream documents are cached in module scope for 120 s.
//
//   GET  /player_api.php?username&password[&action=…]
//   GET  /get.php?username&password[&type=…]        -> master M3U
//   GET  /live/<user>/<pass>/<stream_id>.m3u8|.ts  -> 302 to stream
//   GET  /movie/<user>/<pass>/<stream_id>.mp4      -> 302 to stream
//   GET  /series/<user>/<pass>/<episode_id>.mp4    -> 302 to stream

const REGISTRY_URL =
  "https://raw.githubusercontent.com/eslamfifty40-byte/WESAL/main/docs/registry.json";
const PLAYLIST_URL =
  "https://raw.githubusercontent.com/eslamfifty40-byte/WESAL/main/docs/wesal-channels.m3u";
const CACHE_TTL_MS = 120_000;
const CAIRO_OFFSET_MS = 2 * 60 * 60 * 1000; // Africa/Cairo, fixed +02:00 per spec

// ---------------------------------------------------------------------------
// Types + cached upstream data
// ---------------------------------------------------------------------------

interface RegistryEntry {
  h: string; // sha256 hex of the password
  exp: string; // YYYY-MM-DD
  st: string; // "active" | "disabled"
}

type Registry = Record<string, RegistryEntry>;

type EntryKind = "live" | "movie" | "series";

interface Entry {
  title: string;
  logo: string;
  group: string;
  url: string;
  kind: EntryKind;
  id: number; // stream_id / series_id (FNV-1a of the stream URL)
  episodeId: number; // series only: FNV-1a of url + "#episode"
  categoryId: string;
}

interface Model {
  entries: Entry[];
  liveCategories: { category_id: string; category_name: string }[];
  vodCategories: { category_id: string; category_name: string }[];
  seriesCategories: { category_id: string; category_name: string }[];
  liveById: Map<number, Entry>;
  movieById: Map<number, Entry>;
  seriesById: Map<number, Entry>;
  episodeById: Map<number, Entry>;
}

interface Cache {
  at: number;
  registry: Registry;
  playlistText: string;
  model: Model;
}

let cache: Cache | null = null;

async function loadData(): Promise<Cache> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache;
  const [regRes, plRes] = await Promise.all([
    fetch(REGISTRY_URL),
    fetch(PLAYLIST_URL),
  ]);
  if (!regRes.ok) throw new Error(`registry fetch failed: ${regRes.status}`);
  if (!plRes.ok) throw new Error(`playlist fetch failed: ${plRes.status}`);
  const registry = (await regRes.json()) as Registry;
  const playlistText = await plRes.text();
  cache = {
    at: Date.now(),
    registry,
    playlistText,
    model: buildModel(playlistText),
  };
  return cache;
}

// ---------------------------------------------------------------------------
// Playlist parsing / classification
// ---------------------------------------------------------------------------

// FNV-1a 32-bit: stable across runs and playlist reordering, always a
// positive integer (0 remapped to 1).
function hashId(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h;
}

function parseExtinf(line: string): { logo: string; group: string; title: string } {
  const logo = /tvg-logo="([^"]*)"/.exec(line)?.[1] ?? "";
  const group = /group-title="([^"]*)"/.exec(line)?.[1] ?? "";
  const comma = line.lastIndexOf(",");
  const title = comma >= 0 ? line.slice(comma + 1).trim() : "";
  return { logo, group, title };
}

function classify(url: string, group: string): EntryKind {
  const clean = url.split(/[?#]/)[0];
  const isVod = clean.endsWith(".mp4") || url.includes("archive.org/download");
  if (!isVod) return "live";
  return group.includes("مسلسلات") ? "series" : "movie";
}

function buildModel(playlistText: string): Model {
  const lines = playlistText.split(/\r?\n/);
  const raw: Omit<Entry, "categoryId">[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXTINF")) continue;
    // Stream URL = next non-empty, non-directive line.
    let url = "";
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith("#")) continue;
      url = next;
      i = j;
      break;
    }
    if (!url) continue;
    const { logo, group, title } = parseExtinf(line);
    const kind = classify(url, group);
    raw.push({
      title,
      logo,
      group,
      url,
      kind,
      id: hashId(url),
      episodeId: hashId(url + "#episode"),
    });
  }

  const categoriesFor = (kind: EntryKind) => {
    const seen = new Map<string, string>();
    for (const e of raw) {
      if (e.kind === kind && !seen.has(e.group)) {
        seen.set(e.group, String(seen.size + 1));
      }
    }
    return seen;
  };
  const liveCats = categoriesFor("live");
  const vodCats = categoriesFor("movie");
  const seriesCats = categoriesFor("series");
  const catMap = { live: liveCats, movie: vodCats, series: seriesCats };

  const entries: Entry[] = raw.map((e) => ({
    ...e,
    categoryId: catMap[e.kind].get(e.group) ?? "1",
  }));

  const toCategoryList = (m: Map<string, string>) =>
    [...m.entries()].map(([category_name, category_id]) => ({
      category_id,
      category_name,
    }));

  return {
    entries,
    liveCategories: toCategoryList(liveCats),
    vodCategories: toCategoryList(vodCats),
    seriesCategories: toCategoryList(seriesCats),
    liveById: new Map(entries.filter((e) => e.kind === "live").map((e) => [e.id, e])),
    movieById: new Map(entries.filter((e) => e.kind === "movie").map((e) => [e.id, e])),
    seriesById: new Map(entries.filter((e) => e.kind === "series").map((e) => [e.id, e])),
    episodeById: new Map(
      entries.filter((e) => e.kind === "series").map((e) => [e.episodeId, e]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Cairo time helpers (fixed +02:00)
// ---------------------------------------------------------------------------

function cairoNow(): Date {
  return new Date(Date.now() + CAIRO_OFFSET_MS);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function cairoDateString(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function cairoTimeString(d: Date): string {
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

// Unix seconds of 23:59:59 +02:00 on the given YYYY-MM-DD date.
function expDateUnix(exp: string): number {
  const [y, m, d] = exp.split("-").map((s) => parseInt(s, 10));
  return Math.floor((Date.UTC(y, (m || 1) - 1, d || 1, 23, 59, 59) - CAIRO_OFFSET_MS) / 1000);
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface AuthResult {
  live: boolean;
  entry: RegistryEntry | null;
}

async function authenticate(
  registry: Registry,
  username: string,
  password: string,
): Promise<AuthResult> {
  const entry = registry[username];
  if (!entry || entry.st !== "active") return { live: false, entry: entry ?? null };
  if (entry.exp < cairoDateString(cairoNow())) return { live: false, entry };
  const h = await sha256Hex(password);
  return { live: h === entry.h, entry };
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function authResponse(username: string, entry: RegistryEntry): Response {
  const now = cairoNow();
  return json({
    user_info: {
      username,
      password: "",
      message: "",
      auth: 1,
      status: "Active",
      exp_date: expDateUnix(entry.exp),
      is_trial: "0",
      active_cons: "0",
      created_at: "",
      max_connections: "1",
      allowed_output_formats: ["m3u8", "ts"],
    },
    server_info: {
      url: "wqfoeyxwofkabcpdvzzb.supabase.co",
      port: "443",
      https_port: "443",
      server_protocol: "https",
      rtmp_port: "",
      timestamp_now: Math.floor(Date.now() / 1000),
      time_now: `${cairoDateString(now)} ${cairoTimeString(now)}`,
      timezone: "Africa/Cairo",
    },
  });
}

function disabledResponse(username: string): Response {
  // Xtream convention: HTTP 200 with auth:0 for a failed login.
  return json({ user_info: { auth: 0, status: "Disabled", username } });
}

// ---------------------------------------------------------------------------
// player_api.php actions
// ---------------------------------------------------------------------------

function streamObject(e: Entry, num: number, type: "live" | "movie") {
  const base = {
    num,
    name: e.title,
    stream_type: type,
    stream_id: e.id,
    stream_icon: e.logo,
    epg_channel_id: "",
    added: "",
    category_id: e.categoryId,
    custom_sid: "",
    tv_archive: 0,
    direct_source: "",
    tv_archive_duration: 0,
  };
  return type === "movie"
    ? { ...base, container_extension: "mp4", rating: "" }
    : base;
}

function seriesObject(e: Entry) {
  return {
    series_id: e.id,
    name: e.title,
    cover: e.logo,
    category_id: e.categoryId,
    plot: "",
    cast: "",
    director: "",
    genre: "",
    releaseDate: "",
    last_modified: "",
    rating: "",
    rating_5based: 0,
    backdrop_path: [],
    youtube_trailer: "",
    episode_run_time: "",
  };
}

function categoryList(
  cats: { category_id: string; category_name: string }[],
): Response {
  return json(
    cats.map((c) => ({
      category_id: c.category_id,
      category_name: c.category_name,
      parent_id: 0,
    })),
  );
}

function handlePlayerApi(
  model: Model,
  username: string,
  entry: RegistryEntry,
  params: URLSearchParams,
): Response {
  const action = params.get("action") || "";
  const categoryId = params.get("category_id");

  switch (action) {
    case "":
      return authResponse(username, entry);

    case "get_live_categories":
      return categoryList(model.liveCategories);

    case "get_vod_categories":
      return categoryList(model.vodCategories);

    case "get_series_categories":
      return categoryList(model.seriesCategories);

    case "get_live_streams":
      return json(
        model.entries
          .filter((e) => e.kind === "live")
          .filter((e) => !categoryId || e.categoryId === categoryId)
          .map((e, i) => streamObject(e, i + 1, "live")),
      );

    case "get_vod_streams":
      return json(
        model.entries
          .filter((e) => e.kind === "movie")
          .filter((e) => !categoryId || e.categoryId === categoryId)
          .map((e, i) => streamObject(e, i + 1, "movie")),
      );

    case "get_series":
      return json(
        model.entries
          .filter((e) => e.kind === "series")
          .filter((e) => !categoryId || e.categoryId === categoryId)
          .map((e) => seriesObject(e)),
      );

    case "get_series_info": {
      const seriesId = parseInt(params.get("series_id") || "", 10);
      const s = model.seriesById.get(seriesId);
      if (!s) return json({ seasons: [], episodes: {}, info: {} });
      return json({
        seasons: [
          {
            air_date: "",
            episode_count: 1,
            id: 1,
            name: "Season 1",
            overview: "",
            season_number: 1,
            cover: "",
            cover_big: "",
          },
        ],
        episodes: {
          "1": [
            {
              id: String(s.episodeId),
              episode_num: 1,
              title: s.title,
              container_extension: "mp4",
              info: { movie_image: s.logo, plot: "", duration: "" },
              added: "",
              season: 1,
              direct_source: "",
            },
          ],
        },
        info: seriesObject(s),
      });
    }

    case "get_simple_data_table":
    case "get_short_epg":
      return json({ epg_listings: [] });

    default:
      // Unknown actions still prove auth: answer with the login payload.
      return authResponse(username, entry);
  }
}

// ---------------------------------------------------------------------------
// Stream redirects: /live|movie|series/<user>/<pass>/<id>.<ext>
// ---------------------------------------------------------------------------

function handleRedirect(
  model: Model,
  kind: EntryKind,
  segments: string[],
): Promise<Response> | Response {
  const [, username = "", password = "", file = ""] = segments;
  const id = parseInt(file.split(".")[0], 10);
  return (async () => {
    const { registry } = await loadData();
    const auth = await authenticate(registry, username, password);
    if (!auth.live) return new Response("Forbidden", { status: 403 });
    const table = kind === "live"
      ? model.liveById
      : kind === "movie"
      ? model.movieById
      : model.episodeById;
    const entry = table.get(id);
    if (!entry) return new Response("Not Found", { status: 404 });
    return new Response(null, {
      status: 302,
      headers: { Location: entry.url },
    });
  })();
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  try {
    const url = new URL(req.url);
    // Path after the /xtream mount point (pathname is
    // /functions/v1/xtream/<rest> when deployed).
    const marker = "/xtream";
    const idx = url.pathname.indexOf(marker);
    const rest = idx >= 0 ? url.pathname.slice(idx + marker.length) : url.pathname;
    const segments = rest.split("/").filter((s) => s.length > 0);

    const { registry, playlistText, model } = await loadData();

    // /player_api.php — auth + catalogue API.
    if (rest === "/player_api.php") {
      const username = url.searchParams.get("username") || "";
      const password = url.searchParams.get("password") || "";
      const auth = await authenticate(registry, username, password);
      if (!auth.live || !auth.entry) return disabledResponse(username);
      return handlePlayerApi(model, username, auth.entry, url.searchParams);
    }

    // /get.php — full playlist for authenticated customers only.
    if (rest === "/get.php") {
      const username = url.searchParams.get("username") || "";
      const password = url.searchParams.get("password") || "";
      const auth = await authenticate(registry, username, password);
      return new Response(auth.live ? playlistText : "#EXTM3U\n", {
        status: 200,
        headers: {
          "Content-Type": "audio/x-mpegurl",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    // /live|movie|series/<user>/<pass>/<id>.<ext> — 302 to the real URL.
    if (
      segments.length === 4 &&
      (segments[0] === "live" || segments[0] === "movie" || segments[0] === "series")
    ) {
      return handleRedirect(model, segments[0] as EntryKind, segments);
    }

    return new Response("Not Found", { status: 404 });
  } catch (err) {
    console.error("xtream gateway error:", err);
    return json({ error: "upstream_unavailable" }, 502);
  }
});
