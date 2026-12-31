import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  loadModuleOrder,
  loadServices,
  MODULE_ORDER_STORAGE_KEY,
  saveModuleOrder,
  saveServices,
  SERVICES_STORAGE_KEY,
} from "./probe";
import {
  DEFAULT_PATHING,
  loadPathSettings,
  normalizeConnectionPreference,
  PATHING_STORAGE_KEY,
  savePathSettings,
  type PathSettings,
} from "./pathing";
import type { ServiceConfig } from "./services";
import {
  DEFAULT_WOL,
  loadWolSettings,
  normalizeWolSettings,
  saveWolSettings,
  targetWakeReady,
  WOL_STORAGE_KEY,
  type WolSettings,
} from "./wol";
import {
  loadPhotoDumpApiKey,
  PHOTO_DUMP_API_KEY_STORAGE,
  savePhotoDumpApiKey,
} from "./photoDumpApi";
import {
  HUB_API_TOKEN_STORAGE,
  loadHubApiToken,
  saveHubApiToken,
} from "./hubAuth";

const CONFIG_KIND = "arrs-hub-status-settings";
const CONFIG_VERSION = 1;

/** Every Capacitor Preferences key this app persists (full backup set). */
export const PERSISTED_STORAGE_KEYS = {
  services: SERVICES_STORAGE_KEY,
  moduleOrder: MODULE_ORDER_STORAGE_KEY,
  wol: WOL_STORAGE_KEY,
  pathing: PATHING_STORAGE_KEY,
  photoDumpApiKey: PHOTO_DUMP_API_KEY_STORAGE,
  hubApiToken: HUB_API_TOKEN_STORAGE,
} as const;

export type SettingsBundle = {
  kind: typeof CONFIG_KIND;
  v: typeof CONFIG_VERSION;
  exportedAt: string;
  /** Maps logical sections → Preferences keys (documentation + future importers). */
  storageKeys: typeof PERSISTED_STORAGE_KEYS;
  services: Array<{
    id: string;
    url: string;
    apiKey: string;
    username: string;
    password: string;
    enabled: boolean;
  }>;
  moduleOrder: string[];
  wol: WolSettings;
  pathing: PathSettings;
  /** Hub photo-dump API key (also on services[photo-dump].apiKey). */
  photoDumpApiKey?: string;
  /** Hub control-plane token (X-Arrs-Hub-Token) — separate from photo-dump key. */
  hubApiToken?: string;
};

type ConfigSharePlugin = {
  shareJsonFile(options: {
    fileName: string;
    content: string;
  }): Promise<{ bytes: number; fileName: string }>;
};

const ConfigShare = registerPlugin<ConfigSharePlugin>("ApkShare");

function pickServiceFields(services: ServiceConfig[]): SettingsBundle["services"] {
  return services.map((s) => ({
    id: s.id,
    url: s.url,
    apiKey: s.apiKey,
    username: s.username,
    password: s.password,
    enabled: s.enabled,
  }));
}

function normalizePathing(raw: Partial<PathSettings> | undefined): PathSettings {
  const pathRaw = raw ?? {};
  return {
    homeBaseUrl: String(pathRaw.homeBaseUrl ?? DEFAULT_PATHING.homeBaseUrl),
    connectionPreference: normalizeConnectionPreference(
      pathRaw.connectionPreference ?? DEFAULT_PATHING.connectionPreference,
    ),
  };
}

export async function buildSettingsBundle(
  overrides?: Partial<{
    services: ServiceConfig[];
    moduleOrder: string[];
    wol: WolSettings;
    pathing: PathSettings;
    photoDumpApiKey: string;
    hubApiToken: string;
  }>,
): Promise<SettingsBundle> {
  const [services, moduleOrder, wol, pathing, photoDumpApiKey, hubApiToken] =
    await Promise.all([
      overrides?.services
        ? Promise.resolve(overrides.services)
        : loadServices(),
      overrides?.moduleOrder
        ? Promise.resolve(overrides.moduleOrder)
        : loadModuleOrder(),
      overrides?.wol ? Promise.resolve(overrides.wol) : loadWolSettings(),
      overrides?.pathing
        ? Promise.resolve(overrides.pathing)
        : loadPathSettings(),
      overrides?.photoDumpApiKey !== undefined
        ? Promise.resolve(overrides.photoDumpApiKey)
        : loadPhotoDumpApiKey(),
      overrides?.hubApiToken !== undefined
        ? Promise.resolve(overrides.hubApiToken)
        : loadHubApiToken(),
    ]);

  const fromService =
    services.find((s) => s.id === "photo-dump")?.apiKey.trim() || "";
  const key = (photoDumpApiKey || fromService).trim();

  return {
    kind: CONFIG_KIND,
    v: CONFIG_VERSION,
    exportedAt: new Date().toISOString(),
    storageKeys: { ...PERSISTED_STORAGE_KEYS },
    services: pickServiceFields(services),
    moduleOrder: [...moduleOrder],
    wol: normalizeWolSettings(wol),
    pathing: normalizePathing(pathing),
    photoDumpApiKey: key,
    hubApiToken: String(hubApiToken || "").trim(),
  };
}

/** Blank API keys / passwords / Hub token for safer sharing. */
export function redactSettingsBundle(bundle: SettingsBundle): SettingsBundle {
  return {
    ...bundle,
    photoDumpApiKey: "",
    hubApiToken: "",
    services: bundle.services.map((s) => ({
      ...s,
      apiKey: "",
      password: "",
      username: s.username ? "" : "",
    })),
  };
}

export function serializeSettingsBundle(bundle: SettingsBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

export function parseSettingsBundle(raw: string): SettingsBundle {
  const trimmed = String(raw || "").trim();
  if (!trimmed) throw new Error("Config is empty.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Config is not valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Config root must be an object.");
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== CONFIG_KIND) {
    throw new Error('Not an Arrs Hub Status settings file (missing kind).');
  }
  if (obj.v !== CONFIG_VERSION) {
    throw new Error(`Unsupported settings version: ${String(obj.v)}`);
  }
  if (!Array.isArray(obj.services)) {
    throw new Error("Config services must be an array.");
  }

  const services = obj.services.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("Invalid service entry.");
    }
    const s = item as Record<string, unknown>;
    if (typeof s.id !== "string" || !s.id.trim()) {
      throw new Error("Service entry missing id.");
    }
    return {
      id: s.id.trim(),
      url: typeof s.url === "string" ? s.url : "",
      apiKey: typeof s.apiKey === "string" ? s.apiKey : "",
      username: typeof s.username === "string" ? s.username : "",
      password: typeof s.password === "string" ? s.password : "",
      enabled: typeof s.enabled === "boolean" ? s.enabled : true,
    };
  });

  const moduleOrder = Array.isArray(obj.moduleOrder)
    ? obj.moduleOrder.filter((id): id is string => typeof id === "string")
    : [];

  const wolRaw =
    obj.wol && typeof obj.wol === "object"
      ? (obj.wol as Partial<WolSettings>)
      : {};
  const pathRaw =
    obj.pathing && typeof obj.pathing === "object"
      ? (obj.pathing as Partial<PathSettings>)
      : {};

  return {
    kind: CONFIG_KIND,
    v: CONFIG_VERSION,
    exportedAt:
      typeof obj.exportedAt === "string"
        ? obj.exportedAt
        : new Date().toISOString(),
    storageKeys: { ...PERSISTED_STORAGE_KEYS },
    services,
    moduleOrder,
    wol: normalizeWolSettings(wolRaw),
    pathing: normalizePathing(pathRaw),
    photoDumpApiKey:
      typeof obj.photoDumpApiKey === "string"
        ? obj.photoDumpApiKey
        : services.find((s) => s.id === "photo-dump")?.apiKey || "",
    hubApiToken: typeof obj.hubApiToken === "string" ? obj.hubApiToken : "",
  };
}

export async function applySettingsBundle(
  bundle: SettingsBundle,
  currentServices: ServiceConfig[],
): Promise<{
  services: ServiceConfig[];
  moduleOrder: string[];
  wol: WolSettings;
  pathing: PathSettings;
  hubApiToken: string;
}> {
  const byId = new Map(bundle.services.map((s) => [s.id, s]));
  const [existingPhotoKey, existingHubToken] = await Promise.all([
    loadPhotoDumpApiKey(),
    loadHubApiToken(),
  ]);
  const merged = currentServices.map((def) => {
    const saved = byId.get(def.id);
    if (!saved) return def;
    // Empty secrets in an import (e.g. redacted export) keep current values.
    return {
      ...def,
      url: saved.url,
      apiKey: saved.apiKey.trim() ? saved.apiKey : def.apiKey,
      username: saved.username.trim() ? saved.username : def.username,
      password: saved.password.trim() ? saved.password : def.password,
      enabled: saved.enabled,
    };
  });

  const wol = normalizeWolSettings(bundle.wol);
  const pathing = normalizePathing(bundle.pathing);
  const fromBundlePhoto =
    typeof bundle.photoDumpApiKey === "string"
      ? bundle.photoDumpApiKey.trim()
      : "";
  const photoDumpKey =
    fromBundlePhoto ||
    merged.find((s) => s.id === "photo-dump")?.apiKey.trim() ||
    existingPhotoKey.trim() ||
    "";
  const fromBundleHub = String(bundle.hubApiToken || "").trim();
  const hubApiToken = fromBundleHub || existingHubToken.trim();

  const withPhotoKey = merged.map((s) =>
    s.id === "photo-dump" && photoDumpKey
      ? { ...s, apiKey: photoDumpKey }
      : s,
  );

  await Promise.all([
    saveServices(withPhotoKey),
    saveModuleOrder(bundle.moduleOrder),
    saveWolSettings(wol),
    savePathSettings(pathing),
    savePhotoDumpApiKey(photoDumpKey),
    saveHubApiToken(hubApiToken),
  ]);

  return {
    services: withPhotoKey,
    moduleOrder: bundle.moduleOrder,
    wol,
    pathing,
    hubApiToken,
  };
}

export async function shareSettingsJsonFile(
  json: string,
  fileName = "ArrsHubStatus-settings.json",
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await ConfigShare.shareJsonFile({ fileName, content: json });
    return;
  }

  if (navigator.share && navigator.canShare) {
    const file = new File([json], fileName, { type: "application/json" });
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "Arrs Hub Status settings",
      });
      return;
    }
  }

  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function summarizeBundle(bundle: SettingsBundle): string {
  const withKeys = bundle.services.filter(
    (s) => s.apiKey.trim() || s.password.trim() || s.url.trim(),
  ).length;
  const wolTargets = (["plex", "downloader"] as const)
    .filter((key) => bundle.wol[key].enabled && targetWakeReady(bundle.wol[key]))
    .map((key) => (key === "plex" ? "Plex" : "DL"));
  const wol = !bundle.wol.enabled
    ? "WOL off"
    : wolTargets.length
      ? `WOL ${wolTargets.join("+")}`
      : "WOL on (no MAC)";
  const home = bundle.pathing.homeBaseUrl.trim() || "no LAN base";
  const hub = bundle.wol.hubUrl.trim()
    ? `hub :${bundle.wol.hubPort || DEFAULT_WOL.hubPort}`
    : "no hub";
  return `${withKeys} services · ${wol} · ${home} · ${hub}`;
}

// ---------------------------------------------------------------------------
// Passphrase-encrypted exports
// ---------------------------------------------------------------------------

export const ENCRYPTED_KIND = "arrs-hub-status-settings-encrypted";
const PBKDF2_ITERATIONS = 310_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
export const MIN_EXPORT_PASSPHRASE_LENGTH = 8;

export type EncryptedSettingsFile = {
  kind: typeof ENCRYPTED_KIND;
  v: 1;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  cipher: "AES-256-GCM";
  salt: string;
  iv: string;
  data: string;
};

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(text: string): Uint8Array {
  const bin = atob(String(text || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** True when the text is a passphrase-encrypted settings export. */
export function isEncryptedSettingsFile(raw: string): boolean {
  try {
    const obj = JSON.parse(String(raw || "").trim()) as { kind?: unknown };
    return !!obj && typeof obj === "object" && obj.kind === ENCRYPTED_KIND;
  } catch {
    return false;
  }
}

/** Encrypt a serialized settings bundle with a passphrase (AES-256-GCM, PBKDF2-SHA-256). */
export async function encryptSettingsJson(
  json: string,
  passphrase: string,
): Promise<string> {
  if (!passphrase || passphrase.length < MIN_EXPORT_PASSPHRASE_LENGTH) {
    throw new Error(
      "Use a passphrase of at least " + MIN_EXPORT_PASSPHRASE_LENGTH + " characters.",
    );
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(json),
  );
  const file: EncryptedSettingsFile = {
    kind: ENCRYPTED_KIND,
    v: 1,
    kdf: "PBKDF2-SHA-256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(new Uint8Array(cipher)),
  };
  return JSON.stringify(file, null, 2) + "\n";
}

/** Decrypt an encrypted settings export back to the plain bundle JSON. */
export async function decryptSettingsJson(
  raw: string,
  passphrase: string,
): Promise<string> {
  let file: Partial<EncryptedSettingsFile>;
  try {
    file = JSON.parse(String(raw || "").trim()) as Partial<EncryptedSettingsFile>;
  } catch {
    throw new Error("Encrypted settings file is not valid JSON.");
  }
  if (
    file.kind !== ENCRYPTED_KIND ||
    file.v !== 1 ||
    file.kdf !== "PBKDF2-SHA-256" ||
    file.cipher !== "AES-256-GCM"
  ) {
    throw new Error("Unsupported encrypted settings file.");
  }
  const iterations = Number(file.iterations);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new Error("Unsupported encrypted settings file.");
  }
  if (!passphrase) throw new Error("A passphrase is required.");
  try {
    const salt = fromB64(String(file.salt || ""));
    const iv = fromB64(String(file.iv || ""));
    const data = fromB64(String(file.data || ""));
    if (salt.length < 8 || iv.length !== 12 || data.length < 16) throw new Error("bad");
    const key = await deriveKey(passphrase, salt, iterations);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      data as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("Could not decrypt: wrong passphrase or damaged file.");
  }
}
