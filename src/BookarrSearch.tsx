import { useCallback, useEffect, useState } from "react";
import { useAndroidBackHandler } from "./androidBack";
import {
  BOOK_MEDIA,
  bookLibraryLine,
  bookMediumLabel,
  bookStatus,
  fetchBookarrKeySet,
  isBookarrKeyError,
  requestBook,
  saveBookarrKey,
  searchBooks,
  type BookHit,
  type BookMedium,
} from "./bookarrApi";
import { ServiceIcon } from "./icons";
import type { ServiceConfig } from "./services";

type Draft = {
  key: string | null;
  title: string;
  authors: string;
  olid: string | null;
  medium: BookMedium;
  downloadNow: boolean;
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Cover({ url, medium }: { url: string | null; medium: BookMedium }) {
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    return (
      <img
        className="ombi-search-poster"
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className="ombi-search-poster placeholder" aria-hidden>
      {medium === "audio" ? "🎧" : medium === "comic" ? "💥" : "📖"}
    </span>
  );
}

export function BookarrSearch({
  hubBaseUrl,
  query,
  onQueryChange,
  savedKey = "",
  active = true,
  onOpenNetwork,
}: {
  hubBaseUrl: string;
  query: string;
  onQueryChange: (value: string) => void;
  /** Bookarr key stored on this phone, offered when Hub has none. */
  savedKey?: string;
  active?: boolean;
  onOpenNetwork: () => void;
}) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [medium, setMedium] = useState<BookMedium>("ebook");
  const [results, setResults] = useState<BookHit[]>([]);
  const [searched, setSearched] = useState("");
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  useAndroidBackHandler(() => {
    if (!draft) return false;
    if (!busy) setDraft(null);
    return true;
  }, active && draft != null);

  const checkKey = useCallback(async () => {
    setSetupError(null);
    setConfigured(null);
    try {
      setConfigured(await fetchBookarrKeySet(hubBaseUrl));
    } catch (err) {
      setSetupError(errorText(err));
    }
  }, [hubBaseUrl]);

  useEffect(() => {
    if (!hubBaseUrl.trim()) return;
    let cancelled = false;
    setSetupError(null);
    fetchBookarrKeySet(hubBaseUrl).then(
      (ok) => {
        if (!cancelled) setConfigured(ok);
      },
      (err) => {
        if (!cancelled) setSetupError(errorText(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hubBaseUrl]);

  const fail = (err: unknown) => {
    if (isBookarrKeyError(err)) {
      setConfigured(false);
      setDraft(null);
    }
    setError(errorText(err));
  };

  const saveKey = async (key: string) => {
    if (!key.trim() || savingKey) return;
    setSavingKey(true);
    setError(null);
    try {
      await saveBookarrKey(hubBaseUrl, key);
      setKeyDraft("");
      setConfigured(true);
      setMessage("Bookarr API key saved on Arrs Hub.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSavingKey(false);
    }
  };

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 2 || searching) return;
    setSearching(true);
    setError(null);
    setMessage(null);
    setSearched("");
    try {
      setResults(await searchBooks(hubBaseUrl, q));
      setSearched(q);
    } catch (err) {
      setResults([]);
      fail(err);
    } finally {
      setSearching(false);
    }
  };

  const openDraft = (hit: BookHit | null) => {
    setError(null);
    setMessage(null);
    setDraft({
      key: hit?.key ?? null,
      title: hit?.title ?? searched,
      authors: hit ? hit.authors.join(", ") : "",
      olid: hit?.olid ?? null,
      medium,
      downloadNow: true,
    });
  };

  const submit = async () => {
    if (!draft || busy || !draft.title.trim()) return;
    const hit = results.find((r) => r.key === draft.key);
    setBusy(true);
    setError(null);
    try {
      const res = await requestBook(hubBaseUrl, {
        title: draft.title.trim(),
        authors: hit
          ? hit.authors
          : draft.authors.split(",").map((a) => a.trim()).filter(Boolean),
        olid: draft.olid,
        medium: draft.medium,
        downloadNow: draft.downloadNow,
      });
      setMessage(res.message);
      if (hit) {
        setResults((prev) =>
          prev.map((row) =>
            row.key === hit.key
              ? {
                  ...row,
                  available: res.available ?? row.available,
                  wanted: res.wanted ? [...new Set([...row.wanted, res.wanted])] : row.wanted,
                }
              : row,
          ),
        );
      }
      setDraft(null);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  if (!hubBaseUrl.trim()) {
    return (
      <section className="search-panel bookarr-search">
        <div className="err banner">
          Set the Arrs Hub host in Settings → Network to search books.{" "}
          <button type="button" className="btn chip" onClick={onOpenNetwork}>
            Network settings
          </button>
        </div>
      </section>
    );
  }

  if (setupError) {
    return (
      <section className="search-panel bookarr-search">
        <div className="err banner">{setupError}</div>
        <button type="button" className="btn chip" onClick={() => void checkKey()}>
          Try again
        </button>
      </section>
    );
  }

  if (configured === null) {
    return (
      <section className="search-panel bookarr-search">
        <p className="hint">Checking Bookarr…</p>
      </section>
    );
  }

  if (!configured) {
    return (
      <section className="search-panel bookarr-search">
        <div className="err banner">
          {error || "Bookarr API key required."} Find it in Bookarr → Settings → General.
        </div>
        <form
          className="search-row"
          onSubmit={(e) => {
            e.preventDefault();
            void saveKey(keyDraft);
          }}
        >
          <input
            type="password"
            autoComplete="off"
            aria-label="Bookarr API key"
            placeholder="Paste Bookarr API key"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            disabled={savingKey}
          />
          <button
            type="submit"
            className="btn primary tight"
            disabled={savingKey || !keyDraft.trim()}
          >
            {savingKey ? "…" : "Save"}
          </button>
        </form>
        {savedKey.trim() && !error ? (
          <div className="arr-item-actions">
            <button
              type="button"
              className="btn chip"
              disabled={savingKey}
              onClick={() => void saveKey(savedKey)}
            >
              Use the key saved on this phone
            </button>
          </div>
        ) : null}
        <p className="hint">The key is stored on Arrs Hub.</p>
      </section>
    );
  }

  return (
    <section className="search-panel bookarr-search">
      {error && !draft && <div className="err banner">{error}</div>}
      {message && !error && <div className="ok banner">{message}</div>}

      <div className="photo-dump-toolbar bookarr-formats" role="group" aria-label="Book format">
        {BOOK_MEDIA.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={medium === m.id}
            className={`btn chip${medium === m.id ? " primary" : ""}`}
            onClick={() => setMedium(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <form
        className="search-row"
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch();
        }}
      >
        <input
          type="search"
          enterKeyHint="search"
          maxLength={200}
          aria-label="Search books"
          placeholder={
            medium === "comic"
              ? "Search comics or manga…"
              : medium === "audio"
                ? "Search audiobooks…"
                : "Title, author, or ISBN…"
          }
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          disabled={searching}
        />
        <button
          type="submit"
          className="btn primary tight"
          disabled={searching || query.trim().length < 2}
        >
          {searching ? "…" : "Go"}
        </button>
      </form>

      {searched && (
        <div className="bookarr-manual">
          <p className="hint">
            {results.length
              ? "Not seeing it?"
              : "Nothing came back from Open Library. It may be busy or not list this one."}
          </p>
          <button type="button" className="btn chip" onClick={() => openDraft(null)}>
            Add “{searched}” by hand
          </button>
        </div>
      )}

      <ul className="arr-list ombi-search-list">
        {results.map((hit) => {
          const status = bookStatus(hit, medium);
          const library = bookLibraryLine(hit);
          return (
            <li key={hit.key} className="arr-item ombi-search-item">
              <Cover url={hit.coverUrl} medium={medium} />
              <div className="ombi-search-body">
                <strong>
                  <span className="ombi-kind-badge bookarr-badge">{bookMediumLabel(medium)}</span>{" "}
                  {hit.title}
                  {hit.year ? ` (${hit.year})` : ""}
                </strong>
                <span className="meta">
                  {hit.authors.slice(0, 3).join(", ") || "Unknown author"}
                </span>
                {library && <span className="meta">{library}</span>}
                <div className="arr-item-actions">
                  {status === "available" ? (
                    <span className="ombi-req-status available">Available</span>
                  ) : (
                    <button
                      type="button"
                      className={`btn chip${status === "wanted" ? "" : " primary"}`}
                      disabled={busy}
                      onClick={() => openDraft(hit)}
                    >
                      {status === "wanted" ? "Find again" : "Request"}
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {draft && (
        <div
          className="dash-sheet-scrim"
          onClick={() => {
            if (!busy) setDraft(null);
          }}
        >
          <form
            className="dash-sheet ombi-season-sheet"
            role="dialog"
            aria-labelledby="bookarr-request-title"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="dash-sheet-head">
              <strong id="bookarr-request-title">
                {draft.key ? `Request “${draft.title}”` : "Add to Bookarr"}
              </strong>
            </div>
            {!draft.key && (
              <>
                <label className="field">
                  <span>Title</span>
                  <input
                    type="text"
                    maxLength={300}
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span>Author (optional, separate several with commas)</span>
                  <input
                    type="text"
                    value={draft.authors}
                    onChange={(e) => setDraft({ ...draft, authors: e.target.value })}
                    disabled={busy}
                  />
                </label>
              </>
            )}
            <label className="ombi-request-folder-label" htmlFor="bookarr-medium">
              Format
            </label>
            <select
              id="bookarr-medium"
              className="ombi-request-select"
              value={draft.medium}
              onChange={(e) => setDraft({ ...draft, medium: e.target.value as BookMedium })}
              disabled={busy}
            >
              {BOOK_MEDIA.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <label className="settings-toggle-row">
              <input
                type="checkbox"
                checked={draft.downloadNow}
                onChange={(e) => setDraft({ ...draft, downloadNow: e.target.checked })}
                disabled={busy}
              />
              <span>
                <strong>Download the best release now</strong>
                <span className="hint">
                  {draft.downloadNow
                    ? "Bookarr searches your indexers and sends the best match to your download client."
                    : "The book goes on Bookarr’s Wanted list for later."}
                </span>
              </span>
            </label>
            {error && <div className="err banner">{error}</div>}
            <div className="arr-item-actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn primary"
                disabled={busy || !draft.title.trim()}
              >
                {busy ? (draft.downloadNow ? "Finding release…" : "Adding…") : "Send request"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

/** Bookarr module when the phone has no direct Bookarr address. */
export function BookarrPanel({
  service,
  hubBaseUrl,
  active,
  onBack,
  onOpenSettings,
  onOpenNetwork,
}: {
  service: ServiceConfig;
  hubBaseUrl: string;
  active: boolean;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenNetwork: () => void;
}) {
  const [query, setQuery] = useState("");
  return (
    <div className="page luna-page">
      <header className="luna-top">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
          ←
        </button>
        <h1 className="panel-title">
          <ServiceIcon id="bookarr" color={service.color} size={22} />
          Bookarr
        </h1>
        <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="Settings">
          ⚙
        </button>
      </header>
      <p className="hint" style={{ margin: "0.35rem 1rem 0" }}>
        Search and request through Arrs Hub. Add a Bookarr URL in Settings to open
        Bookarr’s own page from here.
      </p>
      <BookarrSearch
        hubBaseUrl={hubBaseUrl}
        query={query}
        onQueryChange={setQuery}
        savedKey={service.apiKey}
        active={active}
        onOpenNetwork={onOpenNetwork}
      />
    </div>
  );
}
