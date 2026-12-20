import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { formatBytes as formatBytesShared, httpRequest } from "./arrApi";
import { mergeHubAuthHeaders } from "./hubAuth";
import { loadSecretWithMigration, saveSecret } from "./secureStorage";
import { assertSecureTransport } from "./transportGuard";
import { uploadPhotoDumpMediaUri } from "./photoDumpMedia";

/** Legacy plaintext Preferences key (pre-1.0.62); migrated into secure storage on first load. */
export const PHOTO_DUMP_API_KEY_STORAGE = "arrs-mobile-photo-dump-key-v1";
const PHOTO_DUMP_API_KEY_SECURE = "arrs-mobile-photo-dump-key-v2";

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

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

function formatHubHttpError(
  url: string,
  status: number,
  json: Record<string, unknown>,
  fallback: string,
): string {
  const detail =
    typeof json.error === "string" && json.error.trim()
      ? json.error.trim()
      : fallback;
  return `${detail}\nTried: ${url}${status ? ` (HTTP ${status})` : ""}`;
}

export async function loadPhotoDumpApiKey(): Promise<string> {
  try {
    return (
      await loadSecretWithMigration(
        PHOTO_DUMP_API_KEY_SECURE,
        PHOTO_DUMP_API_KEY_STORAGE,
      )
    ).trim();
  } catch (err) {
    console.warn(
      "[photoDump] Failed to read API key from Preferences:",
      err instanceof Error ? err.message : err,
    );
    return "";
  }
}

export async function savePhotoDumpApiKey(key: string): Promise<void> {
  await saveSecret(PHOTO_DUMP_API_KEY_SECURE, PHOTO_DUMP_API_KEY_STORAGE, key);
}

export type PhotoDumpPublicSettings = {
  enabled: boolean;
  rootPath: string;
  rootPathSet: boolean;
  apiKeySet: boolean;
  maxFileBytes: number;
};

export type PhotoDumpFolderList = {
  ok: boolean;
  rootPath: string;
  path: string;
  folders: string[];
};

export type PhotoDumpUploadResult = {
  ok: boolean;
  verified: boolean;
  /** Hub skipped body because X-Content-SHA256 already indexed. */
  duplicate?: boolean;
  folder: string;
  fileName: string;
  size: number;
  sha256: string;
  path: string;
};

export async function fetchPhotoDumpSettings(
  hubUrl: string,
  apiKey?: string,
): Promise<PhotoDumpPublicSettings> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  const url = `${base}/api/photo-dump/settings`;
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = apiKey?.trim();
  if (key) {
    headers["X-Arrs-Hub-Key"] = key;
  }
  const res = await httpRequest(url, {
    method: "GET",
    headers,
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
  const settings = asObject(json.settings);
  return {
    enabled: settings.enabled !== false,
    rootPath: typeof settings.rootPath === "string" ? settings.rootPath : "",
    rootPathSet: Boolean(settings.rootPathSet),
    // Ignore any echoed apiKey from Hub — only trust apiKeySet + local storage.
    apiKeySet: Boolean(settings.apiKeySet),
    maxFileBytes:
      typeof settings.maxFileBytes === "number" && settings.maxFileBytes > 0
        ? settings.maxFileBytes
        : 2 * 1024 * 1024 * 1024,
  };
}

function authHeaders(apiKey: string): Record<string, string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error(
      "Photo dump API key is not set. Paste it from Hub Settings → Photo dump into Settings → Network (or Photo Dump module).",
    );
  }
  return {
    Accept: "application/json",
    "X-Arrs-Hub-Key": key,
  };
}

export async function listPhotoDumpFolders(
  hubUrl: string,
  apiKey: string,
  relativePath = "",
): Promise<PhotoDumpFolderList> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  const q = encodeURIComponent(relativePath.replace(/\\/g, "/"));
  const url = `${base}/api/photo-dump/folders?path=${q}`;
  const res = await httpRequest(url, {
    method: "GET",
    headers: authHeaders(apiKey),
    timeoutMs: 20000,
  });
  const json = asObject(res.data);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      formatHubHttpError(
        url,
        res.status,
        json,
        `Could not list folders (HTTP ${res.status}).`,
      ),
    );
  }
  const folders = Array.isArray(json.folders)
    ? json.folders.filter((f): f is string => typeof f === "string")
    : [];
  return {
    ok: json.ok !== false,
    rootPath: typeof json.rootPath === "string" ? json.rootPath : "",
    path: typeof json.path === "string" ? json.path : relativePath,
    folders,
  };
}

export async function createPhotoDumpFolder(
  hubUrl: string,
  apiKey: string,
  relativePath: string,
): Promise<{ ok: boolean; path: string }> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  const url = `${base}/api/photo-dump/folders`;
  const res = await httpRequest(url, {
    method: "POST",
    headers: {
      ...authHeaders(apiKey),
      "Content-Type": "application/json",
    },
    data: { path: relativePath.replace(/\\/g, "/") },
    timeoutMs: 20000,
  });
  const json = asObject(res.data);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      formatHubHttpError(
        url,
        res.status,
        json,
        `Could not create folder (HTTP ${res.status}).`,
      ),
    );
  }
  return {
    ok: json.ok !== false,
    path: typeof json.path === "string" ? json.path : relativePath,
  };
}

function bytesToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

/** SHA-256 hex (lowercase) of file bytes via SubtleCrypto. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(digest);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Upload raw octets to Hub. Only returns after Hub verifies size + hash
 * (or reports duplicate skip for an already-indexed SHA).
 * On mismatch Hub rejects and does not keep the file — caller must keep phone copy.
 *
 * Prefer {@link uploadPhotoDumpFromUri} on Android — streams from MediaStore
 * without loading the whole file into the WebView (avoids OOM on big dumps).
 */
export async function uploadPhotoDumpFile(
  hubUrl: string,
  apiKey: string,
  opts: {
    fileName: string;
    relativeFolder: string;
    bytes?: ArrayBuffer;
    /** Prefer when already decoded from MediaStore — avoids ArrayBuffer+base64 double hold. */
    base64?: string;
    /** Exact byte length when known (e.g. MediaStore size). */
    size?: number;
    sha256: string;
  },
): Promise<PhotoDumpUploadResult> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  const url = `${base}/api/photo-dump/upload`;
  assertSecureTransport(url);
  if (!opts.bytes && !opts.base64) {
    throw new Error("No file bytes available for upload.");
  }
  const expectedSize =
    opts.bytes?.byteLength ??
    (typeof opts.size === "number" && opts.size > 0 ? opts.size : 0);
  if (!expectedSize) {
    throw new Error("Upload size unknown.");
  }
  const localSha = opts.sha256.toLowerCase();
  const headers: Record<string, string> = {
    ...authHeaders(apiKey),
    "Content-Type": "application/octet-stream",
    "X-File-Name": encodeURIComponent(opts.fileName),
    "X-Relative-Folder": encodeURIComponent(
      opts.relativeFolder.replace(/\\/g, "/"),
    ),
    "X-Content-SHA256": localSha,
    "X-Expected-Size": String(expectedSize),
  };

  // Large video uploads can take a while over WAN.
  const timeoutMs = Math.min(
    30 * 60 * 1000,
    Math.max(120_000, Math.ceil(expectedSize / 50_000) * 1000),
  );

  let status: number;
  let data: unknown;

  if (Capacitor.isNativePlatform()) {
    const base64 = opts.base64 ?? arrayBufferToBase64(opts.bytes!);
    const res = await CapacitorHttp.request({
      url,
      method: "POST",
      headers,
      data: base64,
      dataType: "file",
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    status = res.status;
    data = res.data;
  } else {
    if (!opts.bytes) {
      throw new Error("Browser upload requires ArrayBuffer bytes.");
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: opts.bytes,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    status = res.status;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
  }

  return parsePhotoDumpUploadResult({
    url,
    status,
    data,
    localSha,
    expectedSize,
    fileName: opts.fileName,
  });
}

/**
 * Android-only: hash + stream a content:// URI to Hub without base64 in JS.
 */
export async function uploadPhotoDumpFromUri(
  hubUrl: string,
  apiKey: string,
  opts: {
    uri: string;
    fileName: string;
    relativeFolder: string;
    size: number;
    sha256: string;
  },
): Promise<PhotoDumpUploadResult> {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  const url = `${base}/api/photo-dump/upload`;
  assertSecureTransport(url);
  const expectedSize = opts.size;
  if (!expectedSize || expectedSize <= 0) {
    throw new Error("Upload size unknown.");
  }
  const localSha = opts.sha256.toLowerCase();
  const headers: Record<string, string> = {
    ...authHeaders(apiKey),
    "Content-Type": "application/octet-stream",
    "X-File-Name": encodeURIComponent(opts.fileName),
    "X-Relative-Folder": encodeURIComponent(
      opts.relativeFolder.replace(/\\/g, "/"),
    ),
    "X-Content-SHA256": localSha,
    "X-Expected-Size": String(expectedSize),
  };
  const timeoutMs = Math.min(
    30 * 60 * 1000,
    Math.max(120_000, Math.ceil(expectedSize / 50_000) * 1000),
  );
  const res = await uploadPhotoDumpMediaUri({
    uri: opts.uri,
    url,
    headers,
    timeoutMs,
    expectedSize,
  });
  return parsePhotoDumpUploadResult({
    url,
    status: res.status,
    data: res.data,
    localSha,
    expectedSize,
    fileName: opts.fileName,
  });
}

/**
 * Endpoint + base headers for the native background uploader. Per-file headers
 * (X-File-Name, X-Relative-Folder, X-Content-SHA256, X-Expected-Size) are added
 * natively after hashing; the worker applies the same verification as
 * {@link parsePhotoDumpUploadResult}.
 */
export function buildPhotoDumpUploadConfig(
  hubUrl: string,
  apiKey: string,
): { url: string; headers: Record<string, string> } {
  const base = normalizeBase(hubUrl);
  if (!base) {
    throw new Error(
      "Arrs Hub URL is not set. Open Settings → Network and set Arrs Hub host + port.",
    );
  }
  return {
    url: `${base}/api/photo-dump/upload`,
    headers: mergeHubAuthHeaders(authHeaders(apiKey)),
  };
}

function parsePhotoDumpUploadResult(opts: {
  url: string;
  status: number;
  data: unknown;
  localSha: string;
  expectedSize: number;
  fileName: string;
}): PhotoDumpUploadResult {
  const { url, status, data, localSha, expectedSize, fileName } = opts;
  const json = asObject(data);
  if (status < 200 || status >= 300) {
    const emptyConn = !status || status === 0;
    throw new Error(
      formatHubHttpError(
        url,
        status,
        json,
        emptyConn
          ? "Hub closed the connection with no reply (often already-on-Hub duplicate). Phone copy kept — check Hub folder or retry after Hub update."
          : `Upload failed (HTTP ${status}). Phone copy kept.`,
      ),
    );
  }

  const duplicate = json.duplicate === true;
  const result: PhotoDumpUploadResult = {
    ok: json.ok === true,
    verified: json.verified === true,
    duplicate,
    folder: typeof json.folder === "string" ? json.folder : "",
    fileName: typeof json.fileName === "string" ? json.fileName : fileName,
    size: typeof json.size === "number" ? json.size : expectedSize,
    sha256: typeof json.sha256 === "string" ? json.sha256.toLowerCase() : "",
    path: typeof json.path === "string" ? json.path : "",
  };

  const shaOk = result.sha256 === localSha;
  // Duplicate skip: Hub did not receive the body; trust matching SHA (size may
  // already match the indexed file, but do not hard-require equality).
  const sizeOk = duplicate || result.size === expectedSize;

  if (!result.ok || !result.verified || !shaOk || !sizeOk) {
    throw new Error(
      duplicate
        ? "Hub duplicate response failed verification (hash mismatch). Phone copy kept."
        : "Hub did not verify upload (size/hash mismatch). Phone copy kept.",
    );
  }

  return result;
}

/** Photo Dump copy prefers an em dash when size is missing. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  return formatBytesShared(n) || "—";
}
