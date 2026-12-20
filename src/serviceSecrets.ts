/**
 * Split service credentials out of the plain-Preferences JSON.
 *
 * `arrs-mobile-services-v3` (Capacitor Preferences → SharedPreferences XML) now holds only
 * non-secret fields (URL, enabled, …) with blank credentials; apiKey / username / password live
 * in Keystore-backed secure storage under {@link SERVICE_SECRETS_KEY} as one JSON map by id.
 */
import type { ServiceConfig } from "./services";

export const SERVICE_SECRETS_KEY = "arrs-mobile-service-secrets-v1";

export type ServiceSecret = { apiKey: string; username: string; password: string };
export type ServiceSecrets = Record<string, ServiceSecret>;

type SavedService = Partial<Pick<ServiceConfig, "id" | "apiKey" | "username" | "password">> &
  Record<string, unknown>;

/** Services with credentials blanked, plus the secrets map (only entries that carry a value). */
export function splitServiceSecrets<T extends ServiceConfig>(
  services: T[],
): { publicServices: T[]; secrets: ServiceSecrets } {
  const secrets: ServiceSecrets = {};
  const publicServices = services.map((s) => {
    const apiKey = String(s.apiKey ?? "");
    const username = String(s.username ?? "");
    const password = String(s.password ?? "");
    if (apiKey || username || password) secrets[s.id] = { apiKey, username, password };
    return { ...s, apiKey: "", username: "", password: "" };
  });
  return { publicServices, secrets };
}

/** True when a persisted JSON snapshot still carries plaintext credentials (pre-1.0.62 format). */
export function hasLegacyPlaintextSecrets(saved: SavedService[]): boolean {
  return saved.some((s) => Boolean(s.apiKey || s.username || s.password));
}

/**
 * Credentials found in a legacy JSON snapshot, merged under existing secure entries
 * (a secure value, when present, always wins over the legacy copy).
 */
export function collectLegacySecrets(
  saved: SavedService[],
  existing: ServiceSecrets,
): ServiceSecrets {
  const out: ServiceSecrets = { ...existing };
  for (const s of saved) {
    const id = typeof s.id === "string" ? s.id : "";
    if (!id) continue;
    const apiKey = String(s.apiKey ?? "");
    const username = String(s.username ?? "");
    const password = String(s.password ?? "");
    if (!(apiKey || username || password)) continue;
    const prev = out[id];
    out[id] = {
      apiKey: prev?.apiKey || apiKey,
      username: prev?.username || username,
      password: prev?.password || password,
    };
  }
  return out;
}

export type SecretKv = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
};

/**
 * Load the secrets for a saved services snapshot, migrating legacy plaintext credentials into
 * secure storage once. `migrated` is true only after the secure copy was written AND read back
 * identically, so callers may then safely blank the plaintext JSON. On any storage failure the
 * legacy values are still returned (app keeps working) with `migrated: false`.
 */
export async function resolveServiceSecrets(
  saved: SavedService[],
  kv: SecretKv,
): Promise<{ secrets: ServiceSecrets; migrated: boolean }> {
  let existing: ServiceSecrets = {};
  try {
    existing = parseServiceSecrets(await kv.get(SERVICE_SECRETS_KEY));
  } catch (err) {
    console.warn(
      "[serviceSecrets] secure read failed:",
      err instanceof Error ? err.message : err,
    );
  }
  if (!hasLegacyPlaintextSecrets(saved)) return { secrets: existing, migrated: false };

  const merged = collectLegacySecrets(saved, existing);
  const serialized = JSON.stringify(merged);
  try {
    await kv.set(SERVICE_SECRETS_KEY, serialized);
    const back = await kv.get(SERVICE_SECRETS_KEY);
    return { secrets: merged, migrated: back === serialized };
  } catch (err) {
    console.warn(
      "[serviceSecrets] migration deferred:",
      err instanceof Error ? err.message : err,
    );
    return { secrets: merged, migrated: false };
  }
}

export function parseServiceSecrets(raw: string | null): ServiceSecrets {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: ServiceSecrets = {};
    for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const o = v as Record<string, unknown>;
      out[id] = {
        apiKey: typeof o.apiKey === "string" ? o.apiKey : "",
        username: typeof o.username === "string" ? o.username : "",
        password: typeof o.password === "string" ? o.password : "",
      };
    }
    return out;
  } catch {
    return {};
  }
}
