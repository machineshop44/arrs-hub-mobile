import { hubGetJson, hubPostJson, httpRequest, normalizeBase } from "./http";
import { HubAuthError, isHubAuthFailure, mergeHubAuthHeaders } from "./hubAuth";

export type BookMedium = "ebook" | "audio" | "comic" | "any";

export const BOOK_MEDIA: { id: BookMedium; label: string }[] = [
  { id: "ebook", label: "Ebook" },
  { id: "audio", label: "Audiobook" },
  { id: "comic", label: "Comic / Manga" },
  { id: "any", label: "Any format" },
];

export type BookHit = {
  key: string;
  title: string;
  authors: string[];
  year: string;
  olid: string | null;
  coverUrl: string | null;
  available: BookMedium[];
  wanted: BookMedium[];
};

export type BookRequest = {
  title: string;
  authors: string[];
  olid: string | null;
  medium: BookMedium;
  downloadNow: boolean;
};

export type BookRequestResult = {
  status: string;
  message: string;
  available: BookMedium[] | null;
  wanted: BookMedium | null;
};

export class BookarrError extends Error {
  readonly code: string;
  constructor(message: string, code = "") {
    super(message);
    this.name = "BookarrError";
    this.code = code;
  }
}

export function isBookarrKeyError(err: unknown): boolean {
  return (
    err instanceof BookarrError &&
    (err.code === "bookarr_key_missing" || err.code === "bookarr_key_invalid")
  );
}

const HUB_TOO_OLD = "Update Arrs Hub to 1.4.5 or newer to search books.";

export function bookMediumLabel(medium: BookMedium): string {
  return BOOK_MEDIA.find((m) => m.id === medium)?.label ?? medium;
}

function isMedium(value: unknown): value is BookMedium {
  return BOOK_MEDIA.some((m) => m.id === value);
}

function media(value: unknown): BookMedium[] {
  return Array.isArray(value) ? value.filter(isMedium) : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function requireHub(hubBaseUrl: string): string {
  const base = normalizeBase(hubBaseUrl);
  if (!base) {
    throw new BookarrError("Set the Arrs Hub host in Settings → Network to search books.");
  }
  return base;
}

function check(status: number, data: unknown): Record<string, unknown> {
  if (isHubAuthFailure(status)) throw new HubAuthError(status);
  const body = record(data);
  if (status >= 200 && status < 300 && data && typeof data === "object") return body;
  const error = typeof body.error === "string" ? body.error.trim() : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!error && (status === 404 || status === 405 || (status >= 200 && status < 300))) {
    throw new BookarrError(HUB_TOO_OLD, "hub_too_old");
  }
  throw new BookarrError(error || `Bookarr request failed (HTTP ${status})`, code);
}

async function post(
  hubBaseUrl: string,
  path: string,
  body: object,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const base = requireHub(hubBaseUrl);
  let res: { status: number; data: unknown };
  try {
    // No client URLs: Hub uses the Bookarr address saved on Hub.
    res = await hubPostJson(`${base}${path}`, body, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort|timed? ?out/i.test(msg)) throw new BookarrError("Arrs Hub took too long to answer.");
    throw err;
  }
  return check(res.status, res.data);
}

/** Whether Hub has a Bookarr API key saved. */
export async function fetchBookarrKeySet(hubBaseUrl: string): Promise<boolean> {
  const base = requireHub(hubBaseUrl);
  const { status, data } = await hubGetJson(`${base}/api/arr/credentials`, 10000);
  const creds = record(check(status, data).credentials);
  if (!creds.bookarr) throw new BookarrError(HUB_TOO_OLD, "hub_too_old");
  return record(creds.bookarr).apiKeySet === true;
}

/** Save the Bookarr API key on Hub. */
export async function saveBookarrKey(hubBaseUrl: string, apiKey: string): Promise<void> {
  const base = requireHub(hubBaseUrl);
  const key = apiKey.trim();
  if (!key) throw new BookarrError("Paste your Bookarr API key.");
  const { status, data } = await httpRequest(`${base}/api/arr/credentials`, {
    method: "PUT",
    headers: mergeHubAuthHeaders({
      Accept: "application/json",
      "Content-Type": "application/json",
    }),
    data: { bookarr: key },
    timeoutMs: 15000,
  });
  check(status, data);
}

function coverUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "covers.openlibrary.org"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export async function searchBooks(hubBaseUrl: string, query: string): Promise<BookHit[]> {
  const q = query.trim();
  if (q.length < 2) throw new BookarrError("Enter at least 2 characters to search.");
  const body = await post(hubBaseUrl, "/api/activity/bookarr/search", { query: q }, 60000);
  const rows = Array.isArray(body.results) ? body.results : [];
  return rows.map((raw, i) => {
    const r = record(raw);
    return {
      key: typeof r.key === "string" && r.key ? r.key : `hit-${i}`,
      title: String(r.title ?? ""),
      authors: Array.isArray(r.authors) ? r.authors.map(String).filter(Boolean) : [],
      year: r.year ? String(r.year) : "",
      olid: typeof r.olid === "string" && r.olid ? r.olid : null,
      coverUrl: coverUrl(r.coverUrl),
      available: media(r.available),
      wanted: media(r.wanted),
    };
  }).filter((hit) => hit.title);
}

export async function requestBook(
  hubBaseUrl: string,
  request: BookRequest,
): Promise<BookRequestResult> {
  const body = await post(
    hubBaseUrl,
    "/api/activity/bookarr/request",
    request,
    // Hub waits up to 2 minutes for Bookarr to find a release.
    request.downloadNow ? 180000 : 60000,
  );
  return {
    status: String(body.status ?? ""),
    message:
      typeof body.message === "string" && body.message
        ? body.message
        : `Added “${request.title}” to Bookarr.`,
    available: Array.isArray(body.available) ? media(body.available) : null,
    wanted: isMedium(body.wanted) ? body.wanted : null,
  };
}

export function bookStatus(hit: BookHit, medium: BookMedium): "available" | "wanted" | null {
  if (medium === "any" ? hit.available.length > 0 : hit.available.includes(medium)) {
    return "available";
  }
  if (hit.wanted.includes(medium) || hit.wanted.includes("any")) return "wanted";
  return null;
}

export function bookLibraryLine(hit: BookHit): string {
  const parts: string[] = [];
  if (hit.available.length) {
    parts.push(`In library: ${hit.available.map(bookMediumLabel).join(", ")}`);
  }
  if (hit.wanted.length) {
    parts.push(`Wanted: ${hit.wanted.map(bookMediumLabel).join(", ")}`);
  }
  return parts.join(" · ");
}
