import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// In-memory Capacitor Preferences so storage / migration paths run without a device.
const prefStore = new Map<string, string>();
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: prefStore.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      prefStore.set(key, value);
    },
    remove: async ({ key }: { key: string }) => {
      prefStore.delete(key);
    },
  },
}));

import { httpRequest } from "./http";
import { albumCoverUrl, bookCoverUrl, mediaAuthHeadersFor, mediaCoverUrl } from "./mediaUrl";
import {
  loadSecretWithMigration,
  saveSecret,
  type SecretBackend,
} from "./secureStorage";
import {
  collectLegacySecrets,
  hasLegacyPlaintextSecrets,
  resolveServiceSecrets,
  SERVICE_SECRETS_KEY,
  splitServiceSecrets,
  type SecretKv,
} from "./serviceSecrets";
import type { ServiceConfig } from "./services";
import { fetchSabState } from "./downloadsApi";
import { fetchTautulliActivity, tautulliImageUrl } from "./tautulliApi";
import {
  assertSecureTransport,
  initTransportPolicy,
  InsecureTransportError,
  insecureRemoteHosts,
  isLanOrVpnHost,
  setAllowInsecureRemoteCache,
} from "./transportGuard";
import { posterUrl as ytarrPosterUrl } from "./ytarrApi";
import { setHubApiTokenCache } from "./hubAuth";
import { withHubAuthQuery, withVlcDirectStreamUrl } from "./workoutsApi";

/** RFC 5737 documentation address — public-looking, never a real host. */
const PUBLIC_HOST = "203.0.113.10";
const rand = (tag: string) => `${tag}-${crypto.randomUUID().replace(/-/g, "")}`;

function svc(over: Partial<ServiceConfig> = {}): ServiceConfig {
  return {
    id: "sonarr",
    name: "Sonarr",
    url: "http://192.168.1.50:8989",
    apiKey: "",
    username: "",
    password: "",
    enabled: true,
    color: "#000",
    probe: "arr",
    auth: "apiKey",
    category: "media-management",
    ...over,
  };
}

beforeEach(() => {
  prefStore.clear();
  setAllowInsecureRemoteCache(false);
  setHubApiTokenCache("");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("transport guard: cleartext only on LAN / VPN", () => {
  it("allows LAN, loopback, link-local, Tailscale and local names", () => {
    for (const host of [
      "localhost",
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.9",
      "172.31.255.1",
      "192.168.1.50",
      "169.254.10.10",
      "100.64.0.1",
      "100.127.255.254",
      "plexpc",
      "nas.local",
      "box.lan",
      "pc.home.arpa",
      "mybox.tail1234.ts.net",
      "[::1]",
      "[fd12:3456::1]",
      "[fe80::1]",
    ]) {
      expect(isLanOrVpnHost(host), host).toBe(true);
    }
  });

  it("treats public addresses as non-LAN", () => {
    for (const host of [
      PUBLIC_HOST,
      "8.8.8.8",
      "172.32.0.1",
      "172.15.0.1",
      "100.63.0.1",
      "100.128.0.1",
      "11.0.0.1",
      "hub.example.com",
      "[2001:db8::1]",
      "999.1.1.1",
    ]) {
      expect(isLanOrVpnHost(host), host).toBe(false);
    }
  });

  it("refuses cleartext http:// to a public host, allows https and LAN", () => {
    expect(() => assertSecureTransport(`http://${PUBLIC_HOST}:8989/api/v3/system/status`)).toThrow(
      InsecureTransportError,
    );
    expect(() => assertSecureTransport(`https://${PUBLIC_HOST}:8989/api`)).not.toThrow();
    expect(() => assertSecureTransport("http://192.168.1.50:8989/api")).not.toThrow();
    expect(() => assertSecureTransport("http://hub.example.com/api")).toThrow(/https/);
  });

  it("the explicit override re-allows cleartext remote hosts", () => {
    setAllowInsecureRemoteCache(true);
    expect(() => assertSecureTransport(`http://${PUBLIC_HOST}:8989/api`)).not.toThrow();
  });

  it("httpRequest never touches the network for a refused request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      httpRequest(`http://${PUBLIC_HOST}:7878/api/v3/movie`, {
        headers: { "X-Api-Key": rand("key") },
      }),
    ).rejects.toBeInstanceOf(InsecureTransportError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("httpRequest still works to a LAN host", async () => {
    const fetchMock = vi.fn(async () => ({
      status: 200,
      text: async () => "{}",
      headers: new Headers(),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await httpRequest("http://192.168.1.50:7878/api/v3/movie");
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("the Hub token is not appended to cleartext public stream URLs", () => {
    const token = rand("tok");
    setHubApiTokenCache(token);
    const publicUrl = `http://${PUBLIC_HOST}:3000/api/workouts/media/1`;
    expect(withHubAuthQuery(publicUrl)).not.toContain(token);
    expect(withVlcDirectStreamUrl(publicUrl)).not.toContain(token);
    const lanUrl = "http://192.168.1.20:3000/api/workouts/media/1";
    expect(withHubAuthQuery(lanUrl)).toContain(token);
    expect(withHubAuthQuery(`https://${PUBLIC_HOST}/api/workouts/media/1`)).toContain(token);
  });
});

describe("transport policy bootstrap (existing installs keep working)", () => {
  it("lists only plain-http non-LAN hosts", () => {
    expect(
      insecureRemoteHosts([
        `http://${PUBLIC_HOST}:8989`,
        `https://${PUBLIC_HOST}:7878`,
        "http://192.168.1.50:8989",
        "",
      ]),
    ).toEqual([PUBLIC_HOST]);
  });

  it("grandfathers an install already configured with remote http, once", async () => {
    expect(await initTransportPolicy([`http://${PUBLIC_HOST}:8989`])).toBe(true);
    // Owner later turns it off: the stored choice is respected even though URLs are unchanged.
    prefStore.set("arrs-mobile-allow-insecure-remote-v1", "0");
    expect(await initTransportPolicy([`http://${PUBLIC_HOST}:8989`])).toBe(false);
  });

  it("fresh or LAN-only installs start with the override off", async () => {
    expect(await initTransportPolicy([])).toBe(false);
    prefStore.clear();
    expect(await initTransportPolicy(["http://192.168.1.50:8989", "https://hub.example.com"])).toBe(
      false,
    );
  });
});

describe("API keys never appear in image URLs", () => {
  it("arr cover helpers send the key as a header, not in the URL", () => {
    const key = rand("arrkey");
    const s = svc({ apiKey: key });
    for (const url of [mediaCoverUrl(s, 1), albumCoverUrl(s, 2), bookCoverUrl(s, 3)]) {
      expect(url).not.toContain(key);
      expect(url.toLowerCase()).not.toContain("apikey");
      expect(mediaAuthHeadersFor(url)).toEqual({ "X-Api-Key": key });
    }
  });

  it("Tautulli and Ytarr poster helpers keep the key out of the URL", () => {
    const tKey = rand("tautulli");
    const t = svc({ id: "tautulli", url: "http://192.168.1.60:8181", apiKey: tKey });
    const tUrl = tautulliImageUrl(t, { ratingKey: "42" });
    expect(tUrl).toBeDefined();
    expect(tUrl).not.toContain(tKey);
    expect(tUrl!.toLowerCase()).not.toContain("apikey");
    expect(mediaAuthHeadersFor(tUrl!)).toEqual({ "X-Api-Key": tKey });

    const yKey = rand("ytarr");
    const y = svc({ id: "ytarr", url: "http://192.168.1.70:8199", apiKey: yKey });
    const yUrl = ytarrPosterUrl(y, 7);
    expect(yUrl).not.toContain(yKey);
    expect(mediaAuthHeadersFor(yUrl)).toEqual({ "X-Api-Key": yKey });
  });

  it("a blank key registers no auth", () => {
    const url = mediaCoverUrl(svc({ url: "http://192.168.1.51:8989", apiKey: "" }), 1);
    expect(mediaAuthHeadersFor(url)).toBeUndefined();
  });

  it("SABnzbd posts the API key in the form body, not the URL", async () => {
    const key = rand("sab");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      status: 200,
      text: async () => JSON.stringify({ queue: { slots: [], kbpersec: "0", paused: false } }),
      headers: new Headers(),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchSabState(
      svc({ id: "sabnzbd", url: "http://192.168.1.80:8080/sabnzbd", apiKey: key }),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).not.toContain(key);
    expect(String(url).toLowerCase()).not.toContain("apikey");
    expect(String((init as RequestInit).method).toUpperCase()).toBe("POST");
    expect(String((init as RequestInit).body)).toContain(`apikey=${key}`);
  });

  it("Tautulli API calls use the X-Api-Key header, not ?apikey=", async () => {
    const key = rand("tautulli");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      status: 200,
      text: async () =>
        JSON.stringify({
          response: { result: "success", data: { stream_count: 0, sessions: [] } },
        }),
      headers: new Headers(),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchTautulliActivity(
      svc({ id: "tautulli", url: "http://192.168.1.60:8181", apiKey: key }),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).not.toContain(key);
    expect(new Headers((init as RequestInit).headers).get("x-api-key")).toBe(key);
  });
});

describe("secrets move out of plaintext storage", () => {
  const kvOver = (store: Map<string, string>, failSet = false): SecretKv => ({
    get: async (k) => store.get(k) ?? null,
    set: async (k, v) => {
      if (failSet) throw new Error("keystore unavailable");
      store.set(k, v);
    },
  });

  it("splitServiceSecrets blanks credentials in the plain JSON", () => {
    const apiKey = rand("k");
    const password = rand("pw");
    const { publicServices, secrets } = splitServiceSecrets([
      svc({ apiKey }),
      svc({ id: "qbittorrent", username: "user-" + rand("u"), password }),
    ]);
    const json = JSON.stringify(publicServices);
    expect(json).not.toContain(apiKey);
    expect(json).not.toContain(password);
    expect(secrets.sonarr!.apiKey).toBe(apiKey);
    expect(secrets.qbittorrent!.password).toBe(password);
  });

  it("migrates legacy plaintext service credentials into secure storage (verified)", async () => {
    const apiKey = rand("k");
    const password = rand("pw");
    const legacy = [svc({ apiKey }), svc({ id: "qbittorrent", password })];
    expect(hasLegacyPlaintextSecrets(legacy)).toBe(true);

    const store = new Map<string, string>();
    const { secrets, migrated } = await resolveServiceSecrets(legacy, kvOver(store));
    expect(migrated).toBe(true);
    expect(secrets.sonarr!.apiKey).toBe(apiKey);
    expect(JSON.parse(store.get(SERVICE_SECRETS_KEY)!).qbittorrent.password).toBe(password);

    // After the plaintext JSON is rewritten, nothing is left to migrate and secrets still load.
    const stripped = splitServiceSecrets(legacy).publicServices;
    expect(hasLegacyPlaintextSecrets(stripped)).toBe(false);
    const again = await resolveServiceSecrets(stripped, kvOver(store));
    expect(again.migrated).toBe(false);
    expect(again.secrets.sonarr!.apiKey).toBe(apiKey);
  });

  it("keeps legacy values (and does not strip them) when secure storage fails", async () => {
    const apiKey = rand("k");
    const { secrets, migrated } = await resolveServiceSecrets(
      [svc({ apiKey })],
      kvOver(new Map(), true),
    );
    expect(migrated).toBe(false);
    expect(secrets.sonarr!.apiKey).toBe(apiKey);
  });

  it("a secure value wins over a stale legacy copy", () => {
    const secureKey = rand("new");
    const merged = collectLegacySecrets(
      [svc({ apiKey: rand("old") })],
      { sonarr: { apiKey: secureKey, username: "", password: "" } },
    );
    expect(merged.sonarr!.apiKey).toBe(secureKey);
  });

  function memoryBackend(failSet = false) {
    const secure = new Map<string, string>();
    const legacy = new Map<string, string>();
    const backend: SecretBackend = {
      getSecure: async (k) => secure.get(k) ?? null,
      setSecure: async (k, v) => {
        if (failSet) throw new Error("keystore unavailable");
        secure.set(k, v);
      },
      removeSecure: async (k) => {
        secure.delete(k);
      },
      getLegacy: async (k) => legacy.get(k) ?? null,
      removeLegacy: async (k) => {
        legacy.delete(k);
      },
    };
    return { backend, secure, legacy };
  }

  it("moves a legacy Hub token / photo-dump key to secure storage and deletes the plaintext", async () => {
    const token = rand("hub");
    const { backend, secure, legacy } = memoryBackend();
    legacy.set("legacy-key", token);
    expect(await loadSecretWithMigration("secure-key", "legacy-key", backend)).toBe(token);
    expect(secure.get("secure-key")).toBe(token);
    expect(legacy.has("legacy-key")).toBe(false);
  });

  it("does not lose the secret when the secure write fails", async () => {
    const token = rand("hub");
    const { backend, legacy } = memoryBackend(true);
    legacy.set("legacy-key", token);
    expect(await loadSecretWithMigration("secure-key", "legacy-key", backend)).toBe(token);
    expect(legacy.get("legacy-key")).toBe(token); // retried next launch
  });

  it("saveSecret writes secure storage and clears any plaintext copy", async () => {
    const token = rand("hub");
    const { backend, secure, legacy } = memoryBackend();
    legacy.set("legacy-key", rand("stale"));
    await saveSecret("secure-key", "legacy-key", `  ${token}  `, backend);
    expect(secure.get("secure-key")).toBe(token);
    expect(legacy.has("legacy-key")).toBe(false);
    await saveSecret("secure-key", "legacy-key", "", backend);
    expect(secure.has("secure-key")).toBe(false);
  });
});
