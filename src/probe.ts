import { Preferences } from "@capacitor/preferences";
import { loadDevSeed } from "./devSeed";
import { hubGetJson, httpRequest, normalizeBase } from "./http";
import { mergeHubAuthHeaders, isHubAuthFailure } from "./hubAuth";
import { secureGet, secureSet } from "./secureStorage";
import {
  resolveServiceSecrets,
  SERVICE_SECRETS_KEY,
  splitServiceSecrets,
} from "./serviceSecrets";
import {
  arrApiVersion,
  buildDefaultConfigs,
  isCompanionOnlyService,
  isLocalAppId,
  type ProbeKind,
  type ServiceConfig,
} from "./services";

/** Capacitor Preferences key for the services snapshot (URLs, keys, creds). */
export const SERVICES_STORAGE_KEY = "arrs-mobile-services-v3";
/** Capacitor Preferences key for module list order. */
export const MODULE_ORDER_STORAGE_KEY = "arrs-mobile-module-order-v1";

export type ProbeResult = {
  up: boolean | null;
  latencyMs: number | null;
  message: string;
  /** True when status came from Arrs Hub watchdog instead of a direct probe. */
  viaHub?: boolean;
};

export type HubWatchdogServiceMap = Record<
  string,
  { up: boolean | null; latencyMs: number | null; message: string }
>;

export type HubWatchdogPcConfig = {
  id: string;
  name: string;
  host: string;
  mac: string;
  monitor: boolean;
  wakeOnLan: boolean;
  companionUrl: string;
  companionApiKeySet: boolean;
  companionId: string;
  lastRegisterAt: string | null;
};

export type HubWatchdogPcLive = {
  online: boolean | null;
  lastChecked?: string | null;
  message?: string;
  method?: string | null;
};

export type HubWatchdogWatchService = {
  restartPcId?: string;
  monitor?: boolean;
};

export type HubWatchdogStatus = {
  services: HubWatchdogServiceMap;
  pcs: Record<string, HubWatchdogPcLive>;
  settingsPcs: HubWatchdogPcConfig[];
  watchServices: Record<string, HubWatchdogWatchService>;
};

/** Result of GET /api/watchdog/status — distinguishes auth vs unreachable. */
export type HubWatchdogFetchResult = {
  status: HubWatchdogStatus | null;
  /** Hub responded 401/403 — needs X-Arrs-Hub-Token (not offline). */
  authRequired?: boolean;
};

export type HubHealthInfo = {
  ok: boolean;
  version: string | null;
};

/**
 * Hub watchdog ids that may differ from mobile catalog ids.
 * Lookup is applied both directions when merging hub-first status.
 */
const HUB_SERVICE_ID_ALIASES: Record<string, string[]> = {
  ytarr: ["ytarr", "yt-arr", "yt_arr"],
  flaresolverr: ["flaresolverr", "flare-solverr", "flaresolver"],
  qbittorrent: ["qbittorrent", "qbit", "qbittorrent-nox"],
  sabnzbd: ["sabnzbd", "sab"],
  fileflows: ["fileflows", "file-flows"],
  "fileflows-node": ["fileflows-node", "fileflows_node", "fileflowsnode"],
};

/** Resolve hub watchdog row for a mobile service id (exact id, then aliases). */
export function hubStatusForService(
  hubServices: HubWatchdogServiceMap,
  serviceId: string,
): HubWatchdogServiceMap[string] | undefined {
  const direct = hubServices[serviceId];
  if (direct && direct.up !== null) return direct;
  if (direct) return direct;

  const aliases = HUB_SERVICE_ID_ALIASES[serviceId] || [serviceId];
  for (const alias of aliases) {
    const row = hubServices[alias];
    if (row && row.up !== null) return row;
  }
  for (const alias of aliases) {
    if (hubServices[alias]) return hubServices[alias];
  }

  // Reverse: hub key maps to this mobile id via alias tables.
  for (const [mobileId, list] of Object.entries(HUB_SERVICE_ID_ALIASES)) {
    if (mobileId === serviceId) continue;
    if (!list.includes(serviceId)) continue;
    const row = hubServices[mobileId];
    if (row) return row;
  }
  return undefined;
}

async function hubGet(
  hubBaseUrl: string,
  path: string,
  timeoutMs = 6000,
  /** Control routes (watchdog) get Hub API token; health/version stay open. */
  withHubAuth = false,
): Promise<{ status: number; data: unknown; started: number } | null> {
  const base = normalizeBase(hubBaseUrl);
  if (!base) return null;

  const started = performance.now();
  try {
    const res = await hubGetJson(`${base}${path}`, timeoutMs, withHubAuth);
    const data = typeof res.data === "string" ? null : res.data;
    return { status: res.status, data, started };
  } catch {
    return null;
  }
}

function parseWatchdogServices(
  services: unknown,
  started: number,
): HubWatchdogServiceMap | null {
  if (!services || typeof services !== "object" || Array.isArray(services)) {
    return null;
  }

  const out: HubWatchdogServiceMap = {};
  for (const [id, raw] of Object.entries(services as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as {
      up?: unknown;
      latencyMs?: unknown;
      message?: unknown;
    };
    const up = row.up === true ? true : row.up === false ? false : null;
    out[id] = {
      up,
      latencyMs:
        typeof row.latencyMs === "number"
          ? row.latencyMs
          : Math.round(performance.now() - started),
      message:
        typeof row.message === "string" && row.message.trim()
          ? row.message
          : up === true
            ? "Up"
            : up === false
              ? "Down"
              : "Unknown",
    };
  }
  return out;
}

function parseWatchdogPcs(raw: unknown): Record<string, HubWatchdogPcLive> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, HubWatchdogPcLive> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const row = value as {
      online?: unknown;
      lastChecked?: unknown;
      message?: unknown;
      method?: unknown;
    };
    out[id] = {
      online:
        row.online === true ? true : row.online === false ? false : null,
      lastChecked:
        typeof row.lastChecked === "string" ? row.lastChecked : null,
      message: typeof row.message === "string" ? row.message : undefined,
      method: typeof row.method === "string" ? row.method : null,
    };
  }
  return out;
}

function parseSettingsPcs(raw: unknown): HubWatchdogPcConfig[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const pc = item as Record<string, unknown>;
      return {
        id: String(pc.id || ""),
        name: String(pc.name || "PC").trim() || "PC",
        host: String(pc.host || "").trim(),
        mac: String(pc.mac || "").trim(),
        monitor: pc.monitor !== false,
        wakeOnLan: pc.wakeOnLan !== false,
        companionUrl: String(pc.companionUrl || "").trim(),
        companionApiKeySet: Boolean(pc.companionApiKeySet),
        companionId: String(pc.companionId || "").trim(),
        lastRegisterAt:
          typeof pc.lastRegisterAt === "string" ? pc.lastRegisterAt : null,
      };
    })
    .filter((pc) => pc.id);
}

function parseWatchServices(
  raw: unknown,
): Record<string, HubWatchdogWatchService> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, HubWatchdogWatchService> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !value || typeof value !== "object") continue;
    const row = value as { restartPcId?: unknown; monitor?: unknown };
    out[id] = {
      restartPcId:
        typeof row.restartPcId === "string" ? row.restartPcId.trim() : "",
      monitor: row.monitor !== false,
    };
  }
  return out;
}

/** Parse Arrs Hub version from GET /api/health. */
export async function fetchHubHealth(
  hubBaseUrl: string,
  timeoutMs = 6000,
): Promise<HubHealthInfo | null> {
  const res = await hubGet(hubBaseUrl, "/api/health", timeoutMs);
  if (!res || res.status < 200 || res.status >= 400) return null;
  if (!res.data || typeof res.data !== "object") return null;
  const json = res.data as { ok?: unknown; version?: unknown };
  return {
    ok: json.ok === true,
    version: typeof json.version === "string" ? json.version : null,
  };
}

/**
 * Full watchdog status: service board, live PC probes, and settings PCs
 * (includes Companion-registered downloader PCs).
 */
export async function fetchHubWatchdogStatus(
  hubBaseUrl: string,
  timeoutMs = 6000,
): Promise<HubWatchdogFetchResult> {
  const res = await hubGet(hubBaseUrl, "/api/watchdog/status", timeoutMs, true);
  if (!res) return { status: null };
  if (isHubAuthFailure(res.status)) {
    return { status: null, authRequired: true };
  }
  if (res.status < 200 || res.status >= 400) return { status: null };
  if (!res.data || typeof res.data !== "object") return { status: null };

  const json = res.data as {
    services?: unknown;
    pcs?: unknown;
    settings?: { pcs?: unknown; services?: unknown };
  };
  const services = parseWatchdogServices(json.services, res.started);
  if (!services) return { status: null };

  return {
    status: {
      services,
      pcs: parseWatchdogPcs(json.pcs),
      settingsPcs: parseSettingsPcs(json.settings?.pcs),
      watchServices: parseWatchServices(json.settings?.services),
    },
  };
}

/** 2xx = up; 401/403 = reachable but needs key (not generic Up for 404). */
export function probeResultFromHttpStatus(
  status: number,
  latencyMs: number,
): ProbeResult {
  if (status >= 200 && status < 300) {
    return { up: true, latencyMs, message: "Online" };
  }
  if (status === 401 || status === 403) {
    return { up: true, latencyMs, message: "Up (needs API key)" };
  }
  return { up: false, latencyMs, message: `HTTP ${status}` };
}

async function loadSeed(): Promise<import("./services").CredentialSeed> {
  return (await loadDevSeed()).default ?? {};
}

async function httpGet(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 8000,
): Promise<{ status: number; latencyMs: number; data: unknown }> {
  return httpRequest(url, { headers, timeoutMs });
}

/** Origin-only API URL for Media Home / Bookarr, so nothing rides along in the query. */
export function localAppApiUrl(base: string, path: string): string {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(base) ? base : `http://${base}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return `${url.origin}/api/${path}`;
  } catch {
    return "";
  }
}

function healthBody(data: unknown): { ok?: unknown; version?: unknown } {
  return data && typeof data === "object" ? (data as { ok?: unknown; version?: unknown }) : {};
}

async function probeLocalApp(service: ServiceConfig, base: string): Promise<ProbeResult> {
  const healthUrl = localAppApiUrl(base, "health");
  if (!healthUrl) return { up: false, latencyMs: null, message: "Invalid URL" };
  const { status, latencyMs, data } = await httpGet(healthUrl, { Accept: "application/json" });
  if (status === 421) {
    return {
      up: false,
      latencyMs,
      message: `${service.name} rejected this address (HTTP 421)`,
    };
  }
  const body = healthBody(data);
  if (status < 200 || status >= 300 || body.ok !== true) {
    return { up: false, latencyMs, message: `Health HTTP ${status}` };
  }
  let version = typeof body.version === "string" ? body.version : "";
  const key = service.apiKey.trim();
  if (!version && service.id === "bookarr" && key) {
    try {
      const res = await httpGet(localAppApiUrl(base, "version"), {
        Accept: "application/json",
        "X-Api-Key": key,
      });
      const v = healthBody(res.data);
      if (res.status >= 200 && res.status < 300 && typeof v.version === "string") {
        version = v.version;
      }
    } catch {
      // Version is optional.
    }
  }
  return { up: true, latencyMs, message: version ? `Online · ${version}` : "Online" };
}

export async function probeService(service: ServiceConfig): Promise<ProbeResult> {
  if (isCompanionOnlyService(service)) {
    return {
      up: null,
      latencyMs: null,
      message: "Status via Companion (no web UI)",
    };
  }

  const base = normalizeBase(service.url);
  if (!base) {
    return { up: null, latencyMs: null, message: "No URL" };
  }

  try {
    if (service.probe === "arr") {
      const headers: Record<string, string> = {};
      if (service.apiKey.trim()) headers["X-Api-Key"] = service.apiKey.trim();
      const path = service.apiKey.trim()
        ? `${base}/api/${arrApiVersion(service)}/system/status`
        : `${base}/ping`;
      const { status, latencyMs } = await httpGet(path, headers);
      return probeResultFromHttpStatus(status, latencyMs);
    }

    if (service.probe === "plex") {
      const { status, latencyMs } = await httpGet(`${base}/identity`);
      return probeResultFromHttpStatus(status, latencyMs);
    }

    if (service.id === "bazarr" && service.apiKey.trim()) {
      const headers = { "X-API-KEY": service.apiKey.trim() };
      const { status, latencyMs } = await httpGet(
        `${base}/api/system/status`,
        headers,
      );
      return probeResultFromHttpStatus(status, latencyMs);
    }

    if (service.id === "flaresolverr") {
      // Official lightweight health endpoint (GET /health on :8191).
      const { status, latencyMs } = await httpGet(`${base}/health`);
      return probeResultFromHttpStatus(status, latencyMs);
    }

    if (service.id === "ytarr") {
      const headers: Record<string, string> = {};
      if (service.apiKey.trim()) {
        headers["X-Api-Key"] = service.apiKey.trim();
      }
      // Prefer authenticated system status when a key is configured; health is public.
      const path = service.apiKey.trim()
        ? `${base}/api/system/status`
        : `${base}/api/health`;
      const { status, latencyMs } = await httpGet(path, headers);
      return probeResultFromHttpStatus(status, latencyMs);
    }

    if (isLocalAppId(service.id)) return await probeLocalApp(service, base);

    if (service.id === "workouts" || service.id === "photo-dump") {
      // Probe the module settings endpoint only — never mark Up from hub /api/health
      // alone (a healthy Hub does not mean Photo Dump / Workouts is configured).
      const settingsPath =
        service.id === "photo-dump"
          ? `${base}/api/photo-dump/settings`
          : `${base}/api/workouts/settings`;
      const headers: Record<string, string> =
        service.id === "workouts" ? mergeHubAuthHeaders() : {};
      // Remote photo-dump settings need the Hub key for full details (Hub 1.3.57+).
      if (service.id === "photo-dump" && service.apiKey.trim()) {
        headers["X-Arrs-Hub-Key"] = service.apiKey.trim();
      }
      try {
        const { status, latencyMs, data } = await httpGet(
          settingsPath,
          headers,
        );
        if (service.id === "photo-dump" && data && typeof data === "object") {
          const settings = (data as { settings?: Record<string, unknown> })
            .settings;
          if (status >= 200 && status < 300 && settings) {
            if (settings.enabled === false) {
              return {
                up: false,
                latencyMs,
                message: "Photo dump disabled on Hub",
              };
            }
            if (settings.rootPathSet === false) {
              return {
                up: false,
                latencyMs,
                message: "Photo dump root not configured",
              };
            }
          }
        }
        return probeResultFromHttpStatus(status, latencyMs);
      } catch {
        return {
          up: false,
          latencyMs: null,
          message: "Unreachable",
        };
      }
    }

    const { status, latencyMs } = await httpGet(base);
    return probeResultFromHttpStatus(status, latencyMs);
  } catch (err) {
    return {
      up: false,
      latencyMs: null,
      message: err instanceof Error ? err.message : "Unreachable",
    };
  }
}

export async function loadServices(): Promise<ServiceConfig[]> {
  const seed = await loadSeed();
  const defaults = buildDefaultConfigs(seed);
  try {
    const { value } = await Preferences.get({ key: SERVICES_STORAGE_KEY });
    if (!value) return defaults;
    const parsed = JSON.parse(value) as ServiceConfig[];
    if (!Array.isArray(parsed) || parsed.length === 0) return defaults;
    // Credentials live in Keystore-backed storage; pre-1.0.62 installs still carry them in this
    // plaintext JSON, so migrate once (verified) and then blank the plaintext copy.
    const { secrets, migrated } = await resolveServiceSecrets(parsed, {
      get: secureGet,
      set: secureSet,
    });
    if (migrated) {
      await Preferences.set({
        key: SERVICES_STORAGE_KEY,
        value: JSON.stringify(splitServiceSecrets(parsed).publicServices),
      });
    }
    const byId = new Map(parsed.map((s) => [s.id, s]));
    return defaults.map((def) => {
      const saved = byId.get(def.id);
      if (!saved) return def;
      const secret = secrets[def.id];
      return {
        ...def,
        // Use ?? so an intentionally blank URL is not restored to a default host.
        url: saved.url ?? def.url,
        apiKey: secret?.apiKey ?? saved.apiKey ?? def.apiKey,
        username: secret?.username ?? saved.username ?? def.username,
        password: secret?.password ?? saved.password ?? def.password,
        enabled: saved.enabled,
        // Always use catalog brand color / probe / auth
        color: def.color,
        probe: def.probe as ProbeKind,
        auth: def.auth,
        name: def.name,
      };
    });
  } catch (err) {
    console.warn(
      "[probe] Failed to load saved services; using defaults:",
      err instanceof Error ? err.message : err,
    );
    return defaults;
  }
}

export async function saveServices(services: ServiceConfig[]): Promise<void> {
  // Secrets first: if the Keystore write fails we throw before touching the plaintext snapshot.
  const { publicServices, secrets } = splitServiceSecrets(services);
  await secureSet(SERVICE_SECRETS_KEY, JSON.stringify(secrets));
  await Preferences.set({
    key: SERVICES_STORAGE_KEY,
    value: JSON.stringify(publicServices),
  });
}

/** User-defined module list order (service ids). */
export async function loadModuleOrder(): Promise<string[]> {
  try {
    const { value } = await Preferences.get({ key: MODULE_ORDER_STORAGE_KEY });
    if (!value) return [];
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export async function saveModuleOrder(ids: string[]): Promise<void> {
  await Preferences.set({
    key: MODULE_ORDER_STORAGE_KEY,
    value: JSON.stringify(ids),
  });
}
