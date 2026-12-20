/**
 * Keystore-backed secret storage (API keys, passwords, Hub token).
 *
 * Android: the SecureStore plugin encrypts each value with AES-256-GCM using a non-exportable
 * Android Keystore key (deliberately not the deprecated androidx.security-crypto). Browser/dev
 * builds fall back to Capacitor Preferences under a clearly separate key prefix.
 *
 * Legacy installs kept these values in plain Preferences (SharedPreferences XML). The
 * `*WithMigration` helpers move them over once: write to secure storage, read it back, and only
 * then delete the plaintext copy, so a failed write never loses a secret.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";

type SecureStorePlugin = {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  /** Mirrors the Settings "allow insecure HTTP" toggle for native uploads. */
  setNetworkPolicy(options: { allowInsecureRemote: boolean }): Promise<void>;
};

/** Single registration of the native SecureStore plugin (Capacitor forbids registering twice). */
export const SecureStore = registerPlugin<SecureStorePlugin>("SecureStore");

/** Dev/browser fallback prefix (never used on the Android build). */
const WEB_PREFIX = "arrs-secure-web:";

export async function secureGet(key: string): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    const { value } = await SecureStore.get({ key });
    return typeof value === "string" ? value : null;
  }
  const { value } = await Preferences.get({ key: WEB_PREFIX + key });
  return value ?? null;
}

export async function secureSet(key: string, value: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SecureStore.set({ key, value });
    return;
  }
  await Preferences.set({ key: WEB_PREFIX + key, value });
}

export async function secureRemove(key: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SecureStore.remove({ key });
    return;
  }
  await Preferences.remove({ key: WEB_PREFIX + key });
}

/** Minimal storage surface so the migration logic is testable without Capacitor. */
export type SecretBackend = {
  getSecure(key: string): Promise<string | null>;
  setSecure(key: string, value: string): Promise<void>;
  removeSecure(key: string): Promise<void>;
  getLegacy(key: string): Promise<string | null>;
  removeLegacy(key: string): Promise<void>;
};

export const capacitorSecretBackend: SecretBackend = {
  getSecure: secureGet,
  setSecure: secureSet,
  removeSecure: secureRemove,
  getLegacy: async (key) => (await Preferences.get({ key })).value ?? null,
  removeLegacy: async (key) => {
    await Preferences.remove({ key });
  },
};

/**
 * Read a secret; if it only exists in legacy plaintext Preferences, move it into secure storage
 * (verified read-back before the plaintext copy is removed).
 */
export async function loadSecretWithMigration(
  secureKey: string,
  legacyKey: string,
  backend: SecretBackend = capacitorSecretBackend,
): Promise<string> {
  const secure = await backend.getSecure(secureKey);
  if (secure !== null && secure !== "") {
    // Secure copy wins; make sure no stale plaintext lingers from an interrupted migration.
    const stale = await backend.getLegacy(legacyKey);
    if (stale !== null) await backend.removeLegacy(legacyKey);
    return secure;
  }
  const legacy = ((await backend.getLegacy(legacyKey)) ?? "").trim();
  if (!legacy) return "";
  try {
    await backend.setSecure(secureKey, legacy);
    if ((await backend.getSecure(secureKey)) === legacy) {
      await backend.removeLegacy(legacyKey);
    }
  } catch (err) {
    // Keystore unavailable: keep working with the legacy value and retry on the next launch.
    console.warn(
      "[secureStorage] secret migration deferred:",
      err instanceof Error ? err.message : err,
    );
  }
  return legacy;
}

/** Persist a secret in secure storage and make sure no plaintext legacy copy remains. */
export async function saveSecret(
  secureKey: string,
  legacyKey: string,
  value: string,
  backend: SecretBackend = capacitorSecretBackend,
): Promise<void> {
  const next = String(value ?? "").trim();
  if (next) await backend.setSecure(secureKey, next);
  else await backend.removeSecure(secureKey);
  await backend.removeLegacy(legacyKey);
}
