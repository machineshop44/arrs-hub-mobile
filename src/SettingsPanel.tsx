import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useAndroidBackHandler } from "./androidBack";
import { IconEye, IconEyeOff, ServiceIcon } from "./icons";
import type { AppVersionInfo } from "./apkShare";
import { saveHubApiToken } from "./hubAuth";
import { savePhotoDumpApiKey } from "./photoDumpApi";
import { PhotoDumpQrScan } from "./PhotoDumpQrScan";
import type { PhotoDumpSetupPayload } from "./photoDumpSetupQr";
import { isWanHubUrl } from "./photoDumpSetupApply";
import {
  pathHintLabel,
  type PathSettings,
} from "./pathing";
import { saveServices } from "./probe";
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  isCompanionOnlyService,
  type ServiceConfig,
} from "./services";
import {
  SETTINGS_CARDS,
  SETTINGS_PAGES,
  matchingCards,
  matchingServices,
  settingsPageTitle,
  type SettingsCardId,
  type SettingsPage,
} from "./settingsNav";
import { APP_VERSION_LABEL } from "./version";
import {
  DEFAULT_HUB_PORT,
  buildHubBaseUrl,
  formatMacInput,
  normalizeHubPort,
  normalizeMac,
  resolveHomeCidr,
  splitHubHostAndPort,
  wolTargetLabel,
  type HomeNetworkStatus,
  type WolSettings,
} from "./wol";

export function SecretField({
  label,
  value,
  onChange,
  onBlur,
  fieldKey,
  revealed,
  onToggle,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Persist from the input value — not stale React state (paste+blur race). */
  onBlur: (value: string) => void;
  fieldKey: string;
  revealed: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="secret-input">
        <input
          type={revealed ? "text" : "password"}
          value={value}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onBlur(e.target.value)}
        />
        <button
          type="button"
          className="secret-toggle"
          aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
          onClick={() => onToggle(fieldKey)}
        >
          {revealed ? (
            <IconEyeOff size={18} color="currentColor" />
          ) : (
            <IconEye size={18} color="currentColor" />
          )}
        </button>
      </div>
    </label>
  );
}

function Card({
  id,
  title,
  hint,
  children,
}: {
  id?: SettingsCardId;
  title?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const heading = title ?? (id ? SETTINGS_CARDS[id].title : "");
  return (
    <section className="settings-card" aria-label={heading}>
      <h3 className="settings-card-title">{heading}</h3>
      {hint ? <p className="settings-card-hint">{hint}</p> : null}
      {children}
    </section>
  );
}

function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="settings-switch">
      <span className="settings-switch-copy">
        <span>{label}</span>
        {hint ? <span className="settings-card-hint">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function NavRow({
  title,
  summary,
  onClick,
  icon,
  current,
}: {
  title: string;
  summary?: string;
  onClick: () => void;
  icon?: ReactNode;
  current?: boolean;
}) {
  return (
    <button
      type="button"
      className={`settings-row${current ? " current" : ""}`}
      aria-current={current ? "page" : undefined}
      onClick={onClick}
    >
      {icon}
      <span className="settings-nav-copy">
        <strong>{title}</strong>
        {summary ? <span className="settings-row-summary">{summary}</span> : null}
      </span>
      <span className="settings-nav-chevron" aria-hidden="true">
        ›
      </span>
    </button>
  );
}

function hostSummary(url: string): string {
  const raw = url.trim();
  if (!raw) return "Not set";
  try {
    return new URL(raw).host || raw;
  } catch {
    return raw.replace(/^https?:\/\//i, "").split("/")[0] || raw;
  }
}

const isHubModule = (id: string) => id === "workouts" || id === "photo-dump";

function serviceRowSummary(
  service: ServiceConfig,
  wolHubUrl: string,
  wolHubPort: number,
): string {
  const status = service.enabled ? "On" : "Off";
  if (isCompanionOnlyService(service)) return `${status} · via Companion`;
  let url = isHubModule(service.id) && !service.url.trim() ? wolHubUrl : service.url;
  if (isHubModule(service.id) && url.trim()) {
    url = buildHubBaseUrl(url, wolHubPort);
  }
  if (service.id === "bookarr" && !url.trim() && wolHubUrl.trim()) {
    return `${status} · via Arrs Hub`;
  }
  return `${status} · ${hostSummary(url)}`;
}

const URL_PLACEHOLDERS: Record<string, string> = {
  bookarr: "http://192.168.1.10:8299",
  "media-home": "http://192.168.1.10:8789",
};

const SERVICE_HINTS: Record<string, string> = {
  "fileflows-node":
    "No web page. Status comes from Arrs Hub Companion on the downloader PC.",
  flaresolverr:
    "Status comes from Arrs Hub when it can. This address is the backup check on port 8191.",
  tautulli: "Find the API key in Tautulli → Settings → Web Interface.",
  bookarr:
    "Optional. Leave blank to search books through Arrs Hub. To open Bookarr’s own page, enter an address this phone can reach and allow that host in Bookarr.",
  "media-home":
    "Turn on “Let friends connect from other devices” in Media Home so this phone can reach it.",
};

export type SettingsPanelProps = {
  services: ServiceConfig[];
  setServices: Dispatch<SetStateAction<ServiceConfig[]>>;
  persist: (next: ServiceConfig[]) => Promise<void>;
  wol: WolSettings;
  setWol: Dispatch<SetStateAction<WolSettings>>;
  persistWol: (next: WolSettings) => Promise<void>;
  persistWolFromBlur: (patch: (prev: WolSettings) => WolSettings) => void;
  pathing: PathSettings;
  setPathing: Dispatch<SetStateAction<PathSettings>>;
  persistPathingFromBlur: (patch: (prev: PathSettings) => PathSettings) => void;
  connectionMode: Parameters<typeof pathHintLabel>[0];
  homeNet: HomeNetworkStatus | null;
  hubApiToken: string;
  setHubApiToken: Dispatch<SetStateAction<string>>;
  allowInsecureRemote: boolean;
  setAllowInsecureRemote: (next: boolean) => void;
  /** Configured remote hosts that are plain http:// (credentials unencrypted). */
  insecureExposure: string[];
  revealedSecrets: Record<string, boolean>;
  toggleSecret: (key: string) => void;
  applyPhotoDumpSetup: (
    payload: PhotoDumpSetupPayload,
  ) => boolean | void | Promise<boolean | void>;
  /** Open settings page, or null for the category list. */
  page: SettingsPage | null;
  setPage: (page: SettingsPage | null) => void;
  serviceId: string | null;
  setServiceId: (id: string | null) => void;
  appVersion: AppVersionInfo | null;
  setScreen: (screen: "modules" | "backup") => void;
  setShareMessage: Dispatch<SetStateAction<string | null>>;
  setTransferMessage: Dispatch<SetStateAction<string | null>>;
};

function useWideLayout(): boolean {
  const query = "(min-width: 760px)";
  const [wide, setWide] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return wide;
}

/** Commit the focused field so its blur handler saves before the view changes. */
function commitFocusedField() {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement && el.type !== "search") el.blur();
}

export function SettingsPanel({
  services,
  setServices,
  persist,
  wol,
  setWol,
  persistWol,
  persistWolFromBlur,
  pathing,
  setPathing,
  persistPathingFromBlur,
  connectionMode,
  homeNet,
  hubApiToken,
  setHubApiToken,
  allowInsecureRemote,
  setAllowInsecureRemote,
  insecureExposure,
  revealedSecrets,
  toggleSecret,
  applyPhotoDumpSetup,
  page,
  setPage,
  serviceId,
  setServiceId,
  appVersion,
  setScreen,
  setShareMessage,
  setTransferMessage,
}: SettingsPanelProps) {
  const [search, setSearch] = useState("");
  const wide = useWideLayout();
  const query = search.trim();
  const service = serviceId ? services.find((s) => s.id === serviceId) ?? null : null;
  const activePage: SettingsPage | null = service
    ? "services"
    : page ?? (wide ? "network" : null);

  const cardHits = useMemo(() => (query ? matchingCards(query) : []), [query]);
  const serviceHits = useMemo(
    () => (query ? matchingServices(query, services) : []),
    [query, services],
  );

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page, serviceId]);

  const openPage = (next: SettingsPage | null) => {
    commitFocusedField();
    setSearch("");
    setServiceId(null);
    setPage(next);
  };

  const openService = (id: string) => {
    commitFocusedField();
    setSearch("");
    setPage("services");
    setServiceId(id);
  };

  const leave = () => {
    commitFocusedField();
    setPage(null);
    setServiceId(null);
    setScreen("modules");
  };

  const goBack = () => {
    if (query) {
      setSearch("");
      return;
    }
    commitFocusedField();
    if (service) {
      setServiceId(null);
      setPage("services");
      return;
    }
    if (page && !wide) {
      setPage(null);
      return;
    }
    leave();
  };

  useAndroidBackHandler(() => {
    goBack();
    return true;
  });


  const updateService = (id: string, patch: Partial<ServiceConfig>, save = false) => {
    setServices((prev) => {
      const next = prev.map((s) => (s.id === id ? { ...s, ...patch } : s));
      if (save) void saveServices(next);
      return next;
    });
  };

  const hubBase = wol.hubUrl.trim() ? buildHubBaseUrl(wol.hubUrl, wol.hubPort) : "";
  const path = pathHintLabel(connectionMode);
  const enabledCount = services.filter((s) => s.enabled).length;
  const versionText = appVersion
    ? `${APP_VERSION_LABEL} · build ${appVersion.build}`
    : APP_VERSION_LABEL;

  const wolPlexMac = normalizeMac(wol.plex.mac);
  const wolDlMac = normalizeMac(wol.downloader.mac);
  const summaries: Record<SettingsPage, string> = {
    network: hubBase ? `${path} · Hub ${hostSummary(hubBase)}` : `${path} · Hub not set`,
    services: `${enabledCount} of ${services.length} on`,
    wake: wol.enabled
      ? [
          wol.plex.enabled ? (wolPlexMac ? "Plex PC" : "Plex PC needs a MAC") : "",
          wol.downloader.enabled
            ? wolDlMac
              ? "Downloader PC"
              : "Downloader PC needs a MAC"
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || "On"
      : "Off",
    about: "Export, import, share the APK",
  };

  const derivedCidr = resolveHomeCidr({ ...wol, homeCidr: "" }, pathing.homeBaseUrl);

  const photoKeyField = (fieldKey: string) => (
    <SecretField
      label="Photo dump API key"
      value={services.find((s) => s.id === "photo-dump")?.apiKey || ""}
      fieldKey={fieldKey}
      revealed={!!revealedSecrets[fieldKey]}
      onToggle={toggleSecret}
      onChange={(apiKey) => updateService("photo-dump", { apiKey })}
      onBlur={(raw) => {
        const apiKey = raw.trim();
        updateService("photo-dump", { apiKey }, true);
        void savePhotoDumpApiKey(apiKey);
      }}
    />
  );

  const networkPage = (
    <>
      <Card
        id="hub-connection"
        hint="Optional. Hub supplies status, Workouts, Photo Dump, Books & Comics, and wake relay."
      >
        <div className="settings-split">
          <label className="field">
            <span>Arrs Hub host</span>
            <input
              type="url"
              value={wol.hubUrl}
              placeholder="http://192.168.1.10"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setWol((prev) => ({ ...prev, hubUrl: e.target.value }))}
              onBlur={(e) => {
                const { host, port } = splitHubHostAndPort(e.target.value);
                persistWolFromBlur((prev) => ({
                  ...prev,
                  hubUrl: host,
                  hubPort: port ?? prev.hubPort,
                }));
              }}
            />
          </label>
          <label className="field">
            <span>Port</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={65535}
              aria-label="Arrs Hub port"
              value={wol.hubPort}
              placeholder={String(DEFAULT_HUB_PORT)}
              onChange={(e) =>
                setWol((prev) => ({
                  ...prev,
                  hubPort: normalizeHubPort(e.target.value || DEFAULT_HUB_PORT),
                }))
              }
              onBlur={(e) => {
                const hubPort = normalizeHubPort(e.target.value || DEFAULT_HUB_PORT);
                persistWolFromBlur((prev) => ({ ...prev, hubPort }));
              }}
            />
          </label>
        </div>
        {hubBase ? (
          <p className="settings-card-hint">
            Connects to <code>{hubBase}</code>
          </p>
        ) : null}
      </Card>

      <Card id="hub-keys" hint="Scan the setup QR in Hub Settings, or paste the keys.">
        <PhotoDumpQrScan onPayload={applyPhotoDumpSetup} />
        <SecretField
          label="Hub API token"
          value={hubApiToken}
          fieldKey="hub:apiToken"
          revealed={!!revealedSecrets["hub:apiToken"]}
          onToggle={toggleSecret}
          onChange={setHubApiToken}
          onBlur={(raw) => {
            const token = raw.trim();
            setHubApiToken(token);
            void saveHubApiToken(token);
          }}
        />
        {isWanHubUrl(wol.hubUrl) && !hubApiToken.trim() ? (
          <p className="settings-card-hint wol-warn">
            This Hub address is public and no Hub API token is set.
          </p>
        ) : null}
        {photoKeyField("photo-dump:networkKey")}
      </Card>

      <Card
        id="home-network"
        hint={`On home Wi‑Fi, services switch to this address and keep their ports. Now using ${path}.`}
      >
        <label className="field">
          <span>Home / LAN base URL</span>
          <input
            type="url"
            value={pathing.homeBaseUrl}
            placeholder="http://192.168.1.50"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setPathing((prev) => ({ ...prev, homeBaseUrl: e.target.value }))
            }
            onBlur={(e) => {
              const homeBaseUrl = e.target.value.trim();
              persistPathingFromBlur((prev) => ({
                ...prev,
                homeBaseUrl,
                connectionPreference: "auto",
              }));
            }}
          />
        </label>
        <label className="field">
          <span>Home network CIDR</span>
          <input
            type="text"
            value={wol.homeCidr}
            placeholder={derivedCidr || "192.168.1.0/24"}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setWol((prev) => ({ ...prev, homeCidr: e.target.value }))}
            onBlur={(e) => {
              const homeCidr = e.target.value;
              persistWolFromBlur((prev) => ({ ...prev, homeCidr }));
            }}
          />
        </label>
        <p className="settings-card-hint">
          Leave CIDR blank to work it out from the LAN address.
        </p>
        {homeNet && pathing.homeBaseUrl.trim() && (
          <p className={`settings-card-hint ${homeNet.warnRemote ? "wol-warn" : "wol-ok"}`}>
            {homeNet.onHomeNetwork === true
              ? `Using LAN host. ${homeNet.message}`
              : `Using remote URLs. ${homeNet.message}`}
          </p>
        )}
      </Card>

      <Card id="security">
        <Switch
          label="Allow insecure HTTP to remote hosts"
          hint="Leave off so keys only travel over https://, your LAN, or a VPN."
          checked={allowInsecureRemote}
          onChange={setAllowInsecureRemote}
        />
        {allowInsecureRemote && insecureExposure.length > 0 ? (
          <p className="settings-card-hint wol-warn">
            Currently unencrypted to: {insecureExposure.join(", ")}. Switch these to
            https:// or a VPN, then turn this off.
          </p>
        ) : null}
      </Card>
    </>
  );

  const wakePage = (
    <>
      <Card id="wake-main" hint="Sends a wake packet at home and relays through Hub when away.">
        <Switch
          label="Show wake controls on Home"
          checked={wol.enabled}
          onChange={(enabled) => void persistWol({ ...wol, enabled })}
        />
        <div className="settings-list inset">
          <NavRow
            title="Hub relay"
            summary={hubBase ? hostSummary(hubBase) : "Set Arrs Hub in Network"}
            onClick={() => openPage("network")}
          />
        </div>
      </Card>

      {(["plex", "downloader"] as const).map((targetKey) => {
        const target = wol[targetKey];
        const label = wolTargetLabel(targetKey);
        return (
          <Card key={targetKey} id={targetKey === "plex" ? "wake-plex" : "wake-downloader"}>
            <Switch
              label={`Wake ${label}`}
              checked={target.enabled}
              onChange={(enabled) =>
                void persistWol({ ...wol, [targetKey]: { ...target, enabled } })
              }
            />
            <label className="field">
              <span>MAC address</span>
              <input
                type="text"
                value={target.mac}
                placeholder="AA:BB:CC:DD:EE:FF"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  const mac = formatMacInput(e.target.value);
                  setWol((prev) => ({ ...prev, [targetKey]: { ...prev[targetKey], mac } }));
                }}
                onBlur={(e) => {
                  const mac = formatMacInput(e.target.value);
                  persistWolFromBlur((prev) => ({
                    ...prev,
                    [targetKey]: { ...prev[targetKey], mac },
                  }));
                }}
              />
            </label>
            <label className="field">
              <span>PC host / IP (optional)</span>
              <input
                type="text"
                value={target.targetHost}
                placeholder={targetKey === "plex" ? "192.168.1.10" : "192.168.1.20"}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) =>
                  setWol((prev) => ({
                    ...prev,
                    [targetKey]: { ...prev[targetKey], targetHost: e.target.value },
                  }))
                }
                onBlur={(e) => {
                  const targetHost = e.target.value;
                  persistWolFromBlur((prev) => ({
                    ...prev,
                    [targetKey]: { ...prev[targetKey], targetHost },
                  }));
                }}
              />
            </label>
          </Card>
        );
      })}

      <details className="settings-card settings-details">
        <summary className="settings-card-title">{SETTINGS_CARDS["wake-advanced"].title}</summary>
        {(["plex", "downloader"] as const).map((targetKey) => (
          <label className="field" key={targetKey}>
            <span>Hub PC id ({wolTargetLabel(targetKey)})</span>
            <input
              type="text"
              value={wol[targetKey].hubPcId}
              placeholder="pc-…"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) =>
                setWol((prev) => ({
                  ...prev,
                  [targetKey]: { ...prev[targetKey], hubPcId: e.target.value },
                }))
              }
              onBlur={(e) => {
                const hubPcId = e.target.value;
                persistWolFromBlur((prev) => ({
                  ...prev,
                  [targetKey]: { ...prev[targetKey], hubPcId },
                }));
              }}
            />
          </label>
        ))}
        <div className="settings-split">
          <label className="field">
            <span>Broadcast IP</span>
            <input
              type="text"
              value={wol.broadcastIp}
              placeholder="255.255.255.255"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setWol((prev) => ({ ...prev, broadcastIp: e.target.value }))}
              onBlur={(e) => {
                const broadcastIp = e.target.value || "255.255.255.255";
                persistWolFromBlur((prev) => ({ ...prev, broadcastIp }));
              }}
            />
          </label>
          <label className="field">
            <span>UDP port</span>
            <input
              type="number"
              inputMode="numeric"
              value={wol.port}
              onChange={(e) =>
                setWol((prev) => ({ ...prev, port: Number(e.target.value) || 9 }))
              }
              onBlur={(e) => {
                const port = Number(e.target.value) || 9;
                persistWolFromBlur((prev) => ({ ...prev, port }));
              }}
            />
          </label>
        </div>
      </details>
    </>
  );

  const serviceRow = (s: ServiceConfig) => (
    <NavRow
      key={s.id}
      title={s.name}
      summary={serviceRowSummary(s, wol.hubUrl, wol.hubPort)}
      icon={
        <span className={`settings-row-icon${s.enabled ? "" : " off"}`}>
          <ServiceIcon id={s.id} color={s.color} size={26} />
        </span>
      }
      onClick={() => openService(s.id)}
    />
  );

  const servicesPage = (
    <>
      {CATEGORY_ORDER.map((category) => {
        const items = services.filter((s) => s.category === category);
        if (!items.length) return null;
        return (
          <section key={category} className="settings-group">
            <h3 className="settings-group-label">{CATEGORY_LABELS[category]}</h3>
            <div className="settings-list">{items.map(serviceRow)}</div>
          </section>
        );
      })}
    </>
  );

  const servicePage = (s: ServiceConfig) => {
    const hubModule = isHubModule(s.id);
    const effectiveHub = hubModule ? s.url.trim() || wol.hubUrl.trim() : "";
    return (
      <>
        <Card title="Visibility">
          <Switch
            label="Show on Home"
            checked={s.enabled}
            onChange={(enabled) =>
              void persist(services.map((x) => (x.id === s.id ? { ...x, enabled } : x)))
            }
          />
        </Card>
        <Card
          title="Connection"
          hint={
            hubModule
              ? "Uses the Arrs Hub address from Network unless you enter a different host here."
              : SERVICE_HINTS[s.id]
          }
        >
          <label className="field">
            <span>{hubModule ? "Different Arrs Hub host (optional)" : "Remote URL"}</span>
            <input
              type="url"
              value={s.url}
              placeholder={
                hubModule
                  ? hubBase || `http://192.168.1.10:${wol.hubPort || DEFAULT_HUB_PORT}`
                  : URL_PLACEHOLDERS[s.id] ?? "http://192.168.1.10:port"
              }
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => updateService(s.id, { url: e.target.value })}
              onBlur={(e) => {
                const raw = e.target.value;
                if (hubModule) {
                  const { host, port } = splitHubHostAndPort(raw);
                  updateService(s.id, { url: host || raw.trim() }, true);
                  if (port != null) {
                    persistWolFromBlur((prev) => ({ ...prev, hubPort: port }));
                  }
                  return;
                }
                updateService(s.id, { url: raw }, true);
              }}
            />
          </label>
          {hubModule ? (
            <div className="settings-list inset">
              <NavRow
                title="Arrs Hub connection"
                summary={
                  effectiveHub
                    ? hostSummary(buildHubBaseUrl(effectiveHub, wol.hubPort))
                    : "Set in Network"
                }
                onClick={() => openPage("network")}
              />
            </div>
          ) : null}
        </Card>

        {s.id === "photo-dump" ? (
          <Card title="Sign-in" hint="Same key as Network → Hub keys.">
            <PhotoDumpQrScan onPayload={applyPhotoDumpSetup} />
            {photoKeyField("photo-dump:apiKey")}
          </Card>
        ) : s.auth === "apiKey" || s.id === "tautulli" ? (
          <Card
            title="Sign-in"
            hint={
              s.id === "bookarr"
                ? "Optional. Book search uses the key saved on Arrs Hub."
                : undefined
            }
          >
            <SecretField
              label={
                s.id === "plex"
                  ? "Plex token (for library scans)"
                  : s.id === "bookarr"
                    ? "API key (optional)"
                    : "API key"
              }
              value={s.apiKey}
              fieldKey={`${s.id}:apiKey`}
              revealed={!!revealedSecrets[`${s.id}:apiKey`]}
              onToggle={toggleSecret}
              onChange={(apiKey) => updateService(s.id, { apiKey })}
              onBlur={(raw) => updateService(s.id, { apiKey: raw.trim() }, true)}
            />
            {s.id === "ombi" && (
              <label className="field">
                <span>Request as (Ombi username)</span>
                <input
                  type="text"
                  value={s.username}
                  placeholder="Optional — defaults to the API key owner"
                  autoCapitalize="none"
                  autoCorrect="off"
                  onChange={(e) => updateService(s.id, { username: e.target.value })}
                  onBlur={(e) =>
                    updateService(s.id, { username: e.target.value.trim() }, true)
                  }
                />
              </label>
            )}
          </Card>
        ) : s.auth === "userPass" ? (
          <Card title="Sign-in">
            <label className="field">
              <span>Username</span>
              <input
                type="text"
                value={s.username}
                autoCapitalize="none"
                autoCorrect="off"
                onChange={(e) => updateService(s.id, { username: e.target.value })}
                onBlur={(e) => updateService(s.id, { username: e.target.value }, true)}
              />
            </label>
            <SecretField
              label="Password"
              value={s.password}
              fieldKey={`${s.id}:password`}
              revealed={!!revealedSecrets[`${s.id}:password`]}
              onToggle={toggleSecret}
              onChange={(password) => updateService(s.id, { password })}
              onBlur={(password) => updateService(s.id, { password }, true)}
            />
          </Card>
        ) : null}
      </>
    );
  };

  const aboutPage = (
    <>
      <Card id="backup" hint="Send the APK, or export and import your settings.">
        <div className="settings-list inset">
          <NavRow
            title="Open Backup & transfer"
            onClick={() => {
              commitFocusedField();
              setTransferMessage(null);
              setShareMessage(null);
              setScreen("backup");
            }}
          />
        </div>
      </Card>
      <Card id="about" hint="URLs and keys stay on this device.">
        <p className="settings-about-version">{versionText}</p>
      </Card>
    </>
  );

  const navList = (
    <nav className="settings-list settings-nav" aria-label="Settings categories">
      {SETTINGS_PAGES.map((p) => (
        <NavRow
          key={p.id}
          title={p.title}
          summary={wide ? undefined : summaries[p.id]}
          current={wide && !query && activePage === p.id}
          onClick={() => openPage(p.id)}
        />
      ))}
    </nav>
  );

  const searchBox = (
    <div className="settings-search">
      <input
        type="search"
        enterKeyHint="search"
        placeholder="Search settings"
        aria-label="Search settings"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
    </div>
  );

  const results = (
    <div className="settings-results" aria-live="polite">
      {cardHits.length === 0 && serviceHits.length === 0 ? (
        <p className="settings-card-hint settings-empty">No settings match “{query}”.</p>
      ) : (
        <>
          {cardHits.length > 0 && (
            <section className="settings-group">
              <h3 className="settings-group-label">Settings</h3>
              <div className="settings-list">
                {cardHits.map((id) => (
                  <NavRow
                    key={id}
                    title={SETTINGS_CARDS[id].title}
                    summary={settingsPageTitle(SETTINGS_CARDS[id].page)}
                    onClick={() => openPage(SETTINGS_CARDS[id].page)}
                  />
                ))}
              </div>
            </section>
          )}
          {serviceHits.length > 0 && (
            <section className="settings-group">
              <h3 className="settings-group-label">Services</h3>
              <div className="settings-list">{serviceHits.map(serviceRow)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );

  const pageMeta = SETTINGS_PAGES.find((p) => p.id === activePage);
  const title = service ? service.name : pageMeta ? pageMeta.title : "Settings";
  const content = service ? (
    servicePage(service)
  ) : activePage === "network" ? (
    networkPage
  ) : activePage === "services" ? (
    servicesPage
  ) : activePage === "wake" ? (
    wakePage
  ) : activePage === "about" ? (
    aboutPage
  ) : null;

  return (
    <div className={`page luna-page settings-page${wide ? " wide" : ""}`}>
      <header className="luna-top">
        <button type="button" className="icon-btn" onClick={goBack} aria-label="Back">
          ←
        </button>
        <h1 className={service ? "panel-title" : undefined}>
          {service ? <ServiceIcon id={service.id} color={service.color} size={22} /> : null}
          {wide ? "Settings" : title}
        </h1>
        <button
          type="button"
          className="icon-btn"
          onClick={leave}
          aria-label="Done"
        >
          ✓
        </button>
      </header>

      <div className="settings-layout">
        {wide ? (
          <aside className="settings-sidebar">
            {searchBox}
            {navList}
            <p className="settings-version" aria-label="App version">
              {versionText}
            </p>
          </aside>
        ) : null}

        <div className="settings-main">
          {!wide && !service && (activePage === null || activePage === "services" || query)
            ? searchBox
            : null}
          {query ? (
            results
          ) : activePage === null ? (
            navList
          ) : (
            <>
              {wide ? <h2 className="settings-page-title">{title}</h2> : null}
              {!service && pageMeta ? (
                <p className="settings-page-sub">{pageMeta.subtitle}</p>
              ) : null}
              {content}
              {activePage !== "about" && (activePage !== "services" || service) ? (
                <p className="settings-autosave">Changes save as you leave each field.</p>
              ) : null}
            </>
          )}
          {!wide ? (
            <p className="settings-version" aria-label="App version">
              {versionText}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
