import { normalizeBase } from "./http";
import { insecureTransportHost } from "./transportGuard";
import { httpRequest } from "./arrApi";
import {
  HubAuthError,
  getHubApiTokenCache,
  isHubAuthFailure,
  mergeHubAuthHeaders,
} from "./hubAuth";

function asObject(data: unknown): Record<string, unknown> {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  if (typeof data === "string" && data.trim()) {
    try {
      const parsed = JSON.parse(data) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // keep empty
    }
  }
  return {};
}

/** Strip hubToken / token / api keys from URLs shown in UI or logs. */
export function redactHubAuthUrl(url: string): string {
  const raw = String(url || "");
  if (!raw) return raw;
  try {
    const u = new URL(raw);
    for (const key of [...u.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (
        lower === "hubtoken" ||
        lower === "token" ||
        lower.includes("apikey") ||
        lower.includes("api_key") ||
        lower === "x-arrs-hub-token" ||
        lower === "sig"
      ) {
        u.searchParams.set(key, "***");
      }
    }
    return u.toString();
  } catch {
    return raw.replace(
      /([?&](?:hubToken|token|apiKey|api_key|X-Arrs-Hub-Token|sig)=)[^&]*/gi,
      "$1***",
    );
  }
}

function formatHubHttpError(
  url: string,
  status: number,
  json: Record<string, unknown>,
  fallback: string,
): string {
  if (isHubAuthFailure(status)) return new HubAuthError(status).message;
  const detail =
    typeof json.error === "string" && json.error.trim()
      ? json.error.trim()
      : fallback;
  const safe = redactHubAuthUrl(url);
  return `${detail}\nTried: ${safe}${status ? ` (HTTP ${status})` : ""}`;
}

async function workoutsGet(hubUrl: string, path: string) {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Add it under Settings → Network (Arrs Hub host + port) or Workouts.",
    );
  }
  const url = `${base}${path}`;
  try {
    const res = await httpRequest(url, {
      method: "GET",
      headers: mergeHubAuthHeaders({ Accept: "application/json" }),
      timeoutMs: 15000,
    });
    const json = asObject(res.data);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        formatHubHttpError(
          url,
          res.status,
          json,
          `Hub returned HTTP ${res.status}. Is Arrs Hub online?`,
        ),
      );
    }
    return json;
  } catch (err) {
    if (err instanceof Error && err.message.includes("Tried:")) throw err;
    if (err instanceof Error && err.message.includes("Hub API token")) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`${reason}\nTried: ${redactHubAuthUrl(url)}`);
  }
}

async function workoutsPost(hubUrl: string, path: string, body: unknown) {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Add it under Settings → Network (Arrs Hub host + port) or Workouts.",
    );
  }
  const url = `${base}${path}`;
  try {
    const res = await httpRequest(url, {
      method: "POST",
      headers: mergeHubAuthHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
      }),
      data: body,
      timeoutMs: 30000,
    });
    const json = asObject(res.data);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        formatHubHttpError(
          url,
          res.status,
          json,
          `Hub returned HTTP ${res.status}. Is Arrs Hub online?`,
        ),
      );
    }
    return json;
  } catch (err) {
    if (err instanceof Error && err.message.includes("Tried:")) throw err;
    if (err instanceof Error && err.message.includes("Hub API token")) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`${reason}\nTried: ${redactHubAuthUrl(url)}`);
  }
}

export type WorkoutSettings = {
  plexBaseUrl: string;
  plexToken: string;
  plexTokenSet?: boolean;
  plexUsername?: string;
  librarySectionId: string;
  matchMode: "episode" | "title";
  showTitle: string;
  seasonNumber: number;
  warmupEpisode: number;
  firstDayEpisode: number;
  warmupTitle: string;
  dayTitlePattern: string;
  clientMachineId: string;
  clientName: string;
  dayCount: number;
};

export type WorkoutClient = {
  name: string;
  address: string;
  port: number;
  machineIdentifier: string;
  product?: string;
  castType?: string;
  deviceClass?: string;
  platform?: string;
  provides?: string;
  kind?: "local" | "tv" | "speaker" | "phone" | "app";
  kindLabel?: string;
};

export type WorkoutDay = {
  day: number;
  title: string;
  ratingKey: string;
  episode?: number;
};

export type WorkoutWarmup = {
  title: string;
  ratingKey: string;
  episode?: number;
};

export type WorkoutDiscover = {
  ok: boolean;
  warmup: WorkoutWarmup | null;
  days: WorkoutDay[];
  itemCount?: number;
  hint?: string;
  matchMode?: string;
  showTitle?: string;
};

export type PlaylistItem = {
  title: string;
  ratingKey: string;
  url: string;
  seekable?: boolean;
  durationMs?: number | null;
};

export type PlayResult = {
  ok: boolean;
  mode: "local" | "cast" | "client";
  client: string;
  warmup: string;
  day: string;
  playlist?: PlaylistItem[];
  playQueueID?: number;
};

export const LOCAL_CLIENT_ID = "arrs-hub-local";

export type HubReachability = {
  ok: boolean;
  triedUrl: string;
  detail: string;
};

/** Probe hub health (then workouts settings). Always reports the URL tried. */
export async function probeHubReachable(
  hubUrl: string,
): Promise<HubReachability> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    return {
      ok: false,
      triedUrl: "",
      detail:
        "Arrs Hub URL is not set. Open Settings → Network and set host + port 3000.",
    };
  }

  const healthUrl = `${base}/api/health`;
  try {
    const res = await httpRequest(healthUrl, {
      method: "GET",
      timeoutMs: 8000,
    });
    if (res.status >= 200 && res.status < 500) {
      return {
        ok: true,
        triedUrl: healthUrl,
        detail: `HTTP ${res.status}`,
      };
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // try settings next, but keep health failure for final message
    try {
      const settingsUrl = `${base}/api/workouts/settings`;
      const res = await httpRequest(settingsUrl, {
        method: "GET",
        headers: mergeHubAuthHeaders({ Accept: "application/json" }),
        timeoutMs: 8000,
      });
      if (isHubAuthFailure(res.status)) {
        return {
          ok: false,
          triedUrl: settingsUrl,
          detail: new HubAuthError(res.status).message,
        };
      }
      if (res.status >= 200 && res.status < 400) {
        return {
          ok: true,
          triedUrl: settingsUrl,
          detail: `HTTP ${res.status} (via workouts settings)`,
        };
      }
      return {
        ok: false,
        triedUrl: settingsUrl,
        detail: `HTTP ${res.status} after health failed: ${reason}`,
      };
    } catch (err2) {
      const reason2 = err2 instanceof Error ? err2.message : String(err2);
      return {
        ok: false,
        triedUrl: healthUrl,
        detail: `${reason} · settings: ${reason2}`,
      };
    }
  }

  try {
    const settingsUrl = `${base}/api/workouts/settings`;
    const res = await httpRequest(settingsUrl, {
      method: "GET",
      headers: mergeHubAuthHeaders({ Accept: "application/json" }),
      timeoutMs: 8000,
    });
    if (isHubAuthFailure(res.status)) {
      return {
        ok: false,
        triedUrl: settingsUrl,
        detail: new HubAuthError(res.status).message,
      };
    }
    if (res.status >= 200 && res.status < 400) {
      return {
        ok: true,
        triedUrl: settingsUrl,
        detail: `HTTP ${res.status}`,
      };
    }
    return {
      ok: false,
      triedUrl: settingsUrl,
      detail: `HTTP ${res.status}`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, triedUrl: healthUrl, detail: reason };
  }
}

export async function fetchWorkoutSettings(
  hubUrl: string,
): Promise<WorkoutSettings> {
  const json = await workoutsGet(hubUrl, "/api/workouts/settings");
  const loaded = asObject(json.settings) as Partial<WorkoutSettings>;
  return {
    plexBaseUrl: loaded.plexBaseUrl || "",
    plexToken: loaded.plexToken || "",
    plexTokenSet: Boolean(loaded.plexTokenSet),
    plexUsername: loaded.plexUsername || "",
    librarySectionId: loaded.librarySectionId || "",
    matchMode: loaded.matchMode === "title" ? "title" : "episode",
    showTitle: loaded.showTitle || "Fit With the Force",
    seasonNumber: loaded.seasonNumber ?? 1,
    warmupEpisode: loaded.warmupEpisode ?? 2,
    firstDayEpisode: loaded.firstDayEpisode ?? 3,
    warmupTitle: loaded.warmupTitle || "Warm Up",
    dayTitlePattern: loaded.dayTitlePattern || "Day {n}",
    clientMachineId: loaded.clientMachineId || LOCAL_CLIENT_ID,
    clientName: loaded.clientName || "This device (play here)",
    dayCount: loaded.dayCount || 30,
  };
}

export async function fetchWorkoutClients(
  hubUrl: string,
): Promise<WorkoutClient[]> {
  const json = await workoutsGet(hubUrl, "/api/workouts/clients");
  const list = Array.isArray(json.clients) ? json.clients : [];
  return list.map((raw) => {
    const c = asObject(raw);
    const kindRaw = String(c.kind || "");
    const kind =
      kindRaw === "tv" ||
      kindRaw === "speaker" ||
      kindRaw === "phone" ||
      kindRaw === "app" ||
      kindRaw === "local"
        ? kindRaw
        : undefined;
    return {
      name: String(c.name || "Client"),
      address: String(c.address || ""),
      port: Number(c.port) || 0,
      machineIdentifier: String(c.machineIdentifier || ""),
      product: c.product ? String(c.product) : undefined,
      castType: c.castType ? String(c.castType) : undefined,
      deviceClass: c.deviceClass ? String(c.deviceClass) : undefined,
      platform: c.platform ? String(c.platform) : undefined,
      provides: c.provides ? String(c.provides) : undefined,
      kind,
      kindLabel: c.kindLabel ? String(c.kindLabel) : undefined,
    };
  });
}

export async function fetchWorkoutDiscover(
  hubUrl: string,
): Promise<WorkoutDiscover> {
  const json = await workoutsGet(hubUrl, "/api/workouts/discover");
  const warmupRaw = json.warmup ? asObject(json.warmup) : null;
  const daysRaw = Array.isArray(json.days) ? json.days : [];
  return {
    ok: json.ok !== false,
    warmup: warmupRaw
      ? {
          title: String(warmupRaw.title || "Warm Up"),
          ratingKey: String(warmupRaw.ratingKey || ""),
          episode:
            typeof warmupRaw.episode === "number"
              ? warmupRaw.episode
              : undefined,
        }
      : null,
    days: daysRaw.map((raw) => {
      const d = asObject(raw);
      return {
        day: Number(d.day) || 0,
        title: String(d.title || ""),
        ratingKey: String(d.ratingKey || ""),
        episode: typeof d.episode === "number" ? d.episode : undefined,
      };
    }),
    itemCount: typeof json.itemCount === "number" ? json.itemCount : undefined,
    hint: json.hint ? String(json.hint) : undefined,
    matchMode: json.matchMode ? String(json.matchMode) : undefined,
    showTitle: json.showTitle ? String(json.showTitle) : undefined,
  };
}

export async function playWorkoutDay(
  hubUrl: string,
  day: number,
  clientMachineId: string,
): Promise<PlayResult> {
  const json = await workoutsPost(hubUrl, "/api/workouts/play", {
    day,
    clientMachineId,
  });
  const mode =
    json.mode === "cast" || json.mode === "client" || json.mode === "local"
      ? json.mode
      : "client";
  const playlistRaw = Array.isArray(json.playlist) ? json.playlist : undefined;
  return {
    ok: json.ok !== false,
    mode,
    client: String(json.client || "device"),
    warmup: String(json.warmup || "Warm-up"),
    day: String(json.day || `Day ${day}`),
    playlist: playlistRaw?.map((raw) => {
      const item = asObject(raw);
      return {
        title: String(item.title || ""),
        ratingKey: String(item.ratingKey || ""),
        url: withHubAuthQuery(resolvePlaylistUrl(hubUrl, item)),
        seekable: item.seekable !== false,
        durationMs:
          typeof item.durationMs === "number" ? item.durationMs : null,
      };
    }),
    playQueueID:
      typeof json.playQueueID === "number" ? json.playQueueID : undefined,
  };
}

/**
 * Ensure playlist media is fetched via the hub proxy (never Plex localhost).
 */
export function resolvePlaylistUrl(
  hubUrl: string,
  item: Record<string, unknown>,
): string {
  const ratingKey = String(item.ratingKey || "").trim();
  const raw = String(item.url || "").trim();
  const base = normalizeBase(hubUrl);
  const proxyPath = ratingKey
    ? `/api/workouts/media/${encodeURIComponent(ratingKey)}`
    : "";

  if (raw.includes("/api/workouts/media/")) {
    try {
      // Absolute hub URL already — keep it if host isn't loopback-only dead end
      const u = new URL(raw, base || "http://local.invalid");
      if (u.hostname === "localhost" || u.hostname === "127.0.0.1") {
        // Keep the signed-media query (exp / sig) and any other params.
        return base && proxyPath ? `${base}${proxyPath}${u.search}` : raw;
      }
      return u.toString();
    } catch {
      return base && proxyPath ? `${base}${proxyPath}` : raw;
    }
  }

  // Legacy: direct Plex part URL (often localhost:32400) — rewrite to hub proxy.
  if (ratingKey && base) {
    try {
      const u = new URL(raw);
      if (
        u.hostname === "localhost" ||
        u.hostname === "127.0.0.1" ||
        u.pathname.includes("/library/parts/") ||
        u.pathname.includes("/video/:/transcode/")
      ) {
        return `${base}${proxyPath}`;
      }
    } catch {
      return `${base}${proxyPath}`;
    }
  }

  if (raw.startsWith("/") && base) return `${base}${raw}`;
  return raw || (base && proxyPath ? `${base}${proxyPath}` : "");
}

/** Hub 1.4+ signs workout streams with a short-lived `exp` + `sig`. The long-lived token must not also ride in that URL. */
export function hasSignedMediaQuery(url: string): boolean {
  try {
    const next = new URL(String(url || "").trim(), "http://local.invalid");
    return Boolean(next.searchParams.get("exp") && next.searchParams.get("sig"));
  } catch {
    return false;
  }
}

function stripHubTokenQuery(url: URL): void {
  url.searchParams.delete("hubToken");
  url.searchParams.delete("token");
}

/**
 * Append Hub API token as `hubToken` query so VLC / libVLC can auth without
 * custom headers (Hub accepts hubToken/token query via readHubApiToken).
 * Skipped when the Hub already signed the URL: external players can open `sig`.
 */
export function withHubAuthQuery(url: string): string {
  const trimmed = url.trim();
  const token = getHubApiTokenCache().trim();
  try {
    const next = new URL(trimmed, "http://local.invalid");
    if (hasSignedMediaQuery(trimmed)) {
      stripHubTokenQuery(next);
      if (trimmed.startsWith("/")) return `${next.pathname}${next.search}`;
      if (/^https?:\/\//i.test(trimmed)) return next.toString();
      return trimmed;
    }
  } catch {
    return trimmed;
  }
  // Never put the Hub token in a URL that would travel over cleartext off-LAN.
  if (!trimmed || !token || insecureTransportHost(trimmed) !== null) return trimmed;
  try {
    const next = new URL(trimmed, "http://local.invalid");
    if (!next.pathname.includes("/api/")) return trimmed;
    if (!next.searchParams.get("hubToken")) {
      next.searchParams.set("hubToken", token);
    }
    if (trimmed.startsWith("/")) {
      return `${next.pathname}${next.search}`;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return next.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Mark hub media URLs for VLC direct play (less / no browser-oriented transcode).
 *
 * Hub agent note — honor on `GET /api/workouts/media/:ratingKey`:
 * - `mode=direct` and/or `player=vlc` → proxy the raw Plex part (Matroska/AC3 OK).
 * - Default (no flag) stays browser-safe (may transcode to H.264+AAC MP4).
 * Observed without hub support: HTTP 502 `PLEX_EMPTY` / chrome-mp4-only when
 * source audio is AC3 — VLC opens a black screen because the body is JSON.
 * Remote also needs hubToken query or X-Arrs-Hub-Token (players use query).
 */
export function withVlcDirectStreamUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  try {
    const next = new URL(trimmed, "http://local.invalid");
    if (!next.pathname.includes("/api/workouts/media/")) {
      return trimmed;
    }
    next.searchParams.set("mode", "direct");
    next.searchParams.set("player", "vlc");
    if (hasSignedMediaQuery(trimmed)) {
      stripHubTokenQuery(next);
    } else {
      const token = getHubApiTokenCache().trim();
      if (
        token &&
        insecureTransportHost(trimmed) === null &&
        !next.searchParams.get("hubToken")
      ) {
        next.searchParams.set("hubToken", token);
      }
    }
    if (trimmed.startsWith("/")) {
      return `${next.pathname}${next.search}`;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return next.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

/** Apply {@link withVlcDirectStreamUrl} to each playlist item. */
export function playlistForVlc(items: PlaylistItem[]): PlaylistItem[] {
  return items.map((item) => ({
    ...item,
    url: withVlcDirectStreamUrl(item.url),
  }));
}

export type MediaStreamProbe = {
  ok: boolean;
  url: string;
  status: number;
  detail: string;
  code?: string;
};

function mediaErrorDetail(data: unknown, status: number): {
  detail: string;
  code?: string;
} {
  const json = asObject(data);
  const code =
    typeof json.code === "string" && json.code.trim()
      ? json.code.trim()
      : undefined;
  const error =
    typeof json.error === "string" && json.error.trim()
      ? json.error.trim()
      : "";
  if (error) {
    const hubHint =
      code === "PLEX_EMPTY" || /empty media body|transcod/i.test(error)
        ? " Hub must honor mode=direct&player=vlc and proxy the raw Plex file for VLC (browser MP4 transcode cannot handle AC3/Matroska)."
        : "";
    return {
      detail: `${error}${hubHint}`,
      code,
    };
  }
  if (typeof data === "string" && data.trim().startsWith("{")) {
    try {
      return mediaErrorDetail(JSON.parse(data), status);
    } catch {
      // fall through
    }
  }
  return {
    detail: `Hub media returned HTTP ${status || "error"} (not a playable stream).`,
    code,
  };
}

/**
 * Pre-flight the hub media URL before handing it to VLC.
 * Prefer HEAD so we never buffer a full video into memory (OOM guard).
 * Fall back to a tiny ranged GET only when HEAD is rejected.
 */
export async function probeWorkoutMediaStream(
  url: string,
): Promise<MediaStreamProbe> {
  const trimmed = url.trim();
  if (!trimmed) {
    return {
      ok: false,
      url: "",
      status: 0,
      detail: "No stream URL to probe.",
    };
  }

  const authHeaders = mergeHubAuthHeaders({
    Accept: "*/*",
  });

  const interpret = (
    status: number,
    data: unknown,
  ): MediaStreamProbe | null => {
    if (isHubAuthFailure(status)) {
      return {
        ok: false,
        url: trimmed,
        status,
        detail: new HubAuthError(status).message,
        code: "HUB_AUTH",
      };
    }
    if (status >= 200 && status < 400) {
      const json = asObject(data);
      if (typeof json.error === "string" && json.error.trim()) {
        const parsed = mediaErrorDetail(data, status);
        return {
          ok: false,
          url: trimmed,
          status,
          detail: parsed.detail,
          code: parsed.code,
        };
      }
      if (
        typeof json.code === "string" &&
        /PLEX_|EMPTY|ERROR/i.test(json.code)
      ) {
        const parsed = mediaErrorDetail(data, status);
        return {
          ok: false,
          url: trimmed,
          status,
          detail: parsed.detail,
          code: parsed.code,
        };
      }
      return {
        ok: true,
        url: trimmed,
        status,
        detail: `HTTP ${status}`,
      };
    }
    if (status === 405 || status === 501) return null;
    const parsed = mediaErrorDetail(data, status);
    return {
      ok: false,
      url: trimmed,
      status,
      detail: parsed.detail,
      code: parsed.code,
    };
  };

  try {
    const head = await httpRequest(trimmed, {
      method: "HEAD",
      headers: authHeaders,
      timeoutMs: 12000,
    });
    const fromHead = interpret(head.status, head.data);
    if (fromHead) return fromHead;
  } catch {
    // HEAD unsupported / network — try tiny ranged GET next
  }

  try {
    const res = await httpRequest(trimmed, {
      method: "GET",
      headers: {
        ...authHeaders,
        Range: "bytes=0-1023",
      },
      timeoutMs: 12000,
    });
    // Drop large accidental bodies so we don't keep them around.
    if (typeof res.data === "string" && res.data.length > 8192) {
      res.data = null;
    }
    const fromGet = interpret(res.status, res.data);
    if (fromGet) return fromGet;
    return {
      ok: false,
      url: trimmed,
      status: res.status,
      detail: `Hub media returned HTTP ${res.status || "error"} (not a playable stream).`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: trimmed,
      status: 0,
      detail: `Stream unreachable (${reason}). If you are away from home / on VPN, confirm Arrs Hub host is the reachable WAN/VPN address — not LAN-only.`,
    };
  }
}
