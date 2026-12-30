import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async () => ({ value: null }),
    set: async () => undefined,
    remove: async () => undefined,
  },
}));

import {
  bookStatus,
  fetchBookarrKeySet,
  isBookarrKeyError,
  requestBook,
  saveBookarrKey,
  searchBooks,
} from "./bookarrApi";
import { mergeCompanionDisplayApps } from "./companionStatus";
import { HubAuthError, setHubApiTokenCache } from "./hubAuth";
import { localAppApiUrl, probeService } from "./probe";
import { buildDefaultConfigs, type ServiceConfig } from "./services";
import { matchingCards, matchingServices } from "./settingsNav";

const HUB = "http://192.168.1.10:3000";
const rand = (tag: string) => `${tag}-${crypto.randomUUID().replace(/-/g, "")}`;

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];

function mockFetch(handler: (url: string) => { status?: number; body: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const { status = 200, body } = handler(url);
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }),
  );
}

function service(id: string, over: Partial<ServiceConfig> = {}): ServiceConfig {
  return { ...buildDefaultConfigs().find((s) => s.id === id)!, ...over };
}

beforeEach(() => {
  calls = [];
  setHubApiTokenCache("");
});

afterEach(() => {
  vi.unstubAllGlobals();
  setHubApiTokenCache("");
});

describe("Bookarr and Media Home services", () => {
  it("keeps the Hub service ids", () => {
    expect(service("bookarr").enabled).toBe(true);
    expect(service("media-home").enabled).toBe(false);
    expect(service("media-home").auth).toBe("none");
  });

  it("builds origin-only API URLs", () => {
    expect(localAppApiUrl("http://192.168.1.10:8299/ui?apikey=x", "health")).toBe(
      "http://192.168.1.10:8299/api/health",
    );
    expect(localAppApiUrl("ftp://192.168.1.10", "health")).toBe("");
  });

  it("probes Media Home health", async () => {
    mockFetch(() => ({ body: { ok: true, version: "1.5.3" } }));
    const res = await probeService(service("media-home", { url: "http://192.168.1.10:8789" }));
    expect(res.up).toBe(true);
    expect(res.message).toBe("Online · 1.5.3");
    expect(calls[0]!.url).toBe("http://192.168.1.10:8789/api/health");
  });

  it("sends the Bookarr key only as a header", async () => {
    const key = rand("book");
    mockFetch((url) => ({
      body: url.endsWith("/version") ? { ok: true, version: "1.5.1" } : { ok: true },
    }));
    const res = await probeService(
      service("bookarr", { url: "http://192.168.1.10:8299", apiKey: key }),
    );
    expect(res.message).toBe("Online · 1.5.1");
    expect(calls.every((c) => !c.url.includes(key))).toBe(true);
    expect((calls[1]!.init.headers as Record<string, string>)["X-Api-Key"]).toBe(key);
  });

  it("reports a rejected host", async () => {
    mockFetch(() => ({ status: 421, body: { detail: "bad host" } }));
    const res = await probeService(service("bookarr", { url: "http://192.168.1.10:8299" }));
    expect(res.up).toBe(false);
    expect(res.message).toContain("421");
  });

  it("orders Companion apps like Hub", () => {
    const apps = mergeCompanionDisplayApps([], [
      { id: "bookarr" },
      { id: "media-home" },
      { id: "surfshark" },
    ]);
    expect(apps.map((a) => a.id)).toEqual(["surfshark", "media-home", "bookarr"]);
  });
});

describe("Bookarr through Hub", () => {
  it("searches with the Hub token and no client URLs", async () => {
    const token = rand("hub");
    setHubApiTokenCache(token);
    mockFetch(() => ({
      body: {
        results: [
          {
            key: "OL1W",
            title: "Dune",
            authors: ["Frank Herbert"],
            year: "1965",
            olid: "OL1W",
            coverUrl: "https://covers.openlibrary.org/b/isbn/0441172717-M.jpg?default=false",
            available: ["ebook"],
            wanted: ["audio"],
          },
          { key: "x", title: "Other", coverUrl: "http://192.168.1.1/x.jpg" },
        ],
      },
    }));
    const hits = await searchBooks(HUB, "dune");
    expect(calls[0]!.url).toBe(`${HUB}/api/activity/bookarr/search`);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ query: "dune" });
    expect((calls[0]!.init.headers as Record<string, string>)["X-Arrs-Hub-Token"]).toBe(token);
    expect(hits[0]!.coverUrl).toContain("covers.openlibrary.org");
    expect(hits[1]!.coverUrl).toBeNull();
    expect(bookStatus(hits[0]!, "ebook")).toBe("available");
    expect(bookStatus(hits[0]!, "audio")).toBe("wanted");
    expect(bookStatus(hits[0]!, "comic")).toBeNull();
  });

  it("sends requests to Hub", async () => {
    mockFetch(() => ({
      body: { status: "downloading", message: "Sent", available: [], wanted: "comic" },
    }));
    const res = await requestBook(HUB, {
      title: "Saga",
      authors: [],
      olid: null,
      medium: "comic",
      downloadNow: true,
    });
    expect(calls[0]!.url).toBe(`${HUB}/api/activity/bookarr/request`);
    expect(res).toEqual({ status: "downloading", message: "Sent", available: [], wanted: "comic" });
  });

  it("surfaces key and Hub auth errors", async () => {
    mockFetch(() => ({ status: 400, body: { error: "Add key", code: "bookarr_key_missing" } }));
    const err = await searchBooks(HUB, "dune").catch((e) => e);
    expect(isBookarrKeyError(err)).toBe(true);

    mockFetch(() => ({ status: 401, body: { error: "nope" } }));
    await expect(searchBooks(HUB, "dune")).rejects.toBeInstanceOf(HubAuthError);
  });

  it("detects a Hub without Bookarr search", async () => {
    mockFetch(() => ({ body: { credentials: { sonarr: { apiKeySet: true } } } }));
    await expect(fetchBookarrKeySet(HUB)).rejects.toThrow(/1\.4\.5/);
    mockFetch(() => ({ status: 404, body: "<html></html>" }));
    await expect(searchBooks(HUB, "dune")).rejects.toThrow(/1\.4\.5/);
  });

  it("saves the Bookarr key on Hub", async () => {
    const key = rand("book");
    mockFetch(() => ({ body: { ok: true, credentials: {} } }));
    await saveBookarrKey(HUB, ` ${key} `);
    expect(calls[0]!.init.method).toBe("PUT");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ bookarr: key });
  });
});

describe("settings search", () => {
  it("finds cards and services", () => {
    expect(matchingCards("cidr")).toEqual(["home-network"]);
    expect(matchingCards("insecure")).toEqual(["security"]);
    expect(matchingServices("bookarr", buildDefaultConfigs()).map((s) => s.id)).toEqual([
      "bookarr",
    ]);
    expect(matchingCards("zzzz")).toEqual([]);
  });
});
