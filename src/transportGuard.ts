/**
 * Transport policy: secrets (API keys, Hub token, passwords) must never cross the internet in
 * cleartext.
 *
 * Android's network_security_config cannot express "cleartext only for private ranges" (no CIDR),
 * so cleartext is permitted at the platform level and this module enforces the LAN-only rule for
 * every request the app makes. Native Photo Dump uploads are guarded by the Java mirror
 * (NetworkPolicy.java).
 *
 * Allowed over plain http://: localhost, loopback, RFC1918, link-local, CGNAT / Tailscale
 * (100.64.0.0/10, *.ts.net), IPv6 loopback / ULA / link-local, *.local, *.lan, *.home.arpa,
 * *.internal, and single-label LAN hostnames. Everything else must use https:// — or the owner
 * flips the explicit "Allow insecure HTTP to remote hosts" override in Settings → Network.
 */
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { SecureStore } from "./secureStorage";

export const ALLOW_INSECURE_REMOTE_STORAGE = "arrs-mobile-allow-insecure-remote-v1";

export const INSECURE_REMOTE_HINT =
  "Use https:// or a VPN (Tailscale/WireGuard) for remote access, or enable " +
  "“Allow insecure HTTP to remote hosts” in Settings → Network.";

export class InsecureTransportError extends Error {
  readonly host: string;
  constructor(host: string) {
    super(
      `Blocked: refusing to send credentials over unencrypted http:// to ${host}. ${INSECURE_REMOTE_HINT}`,
    );
    this.name = "InsecureTransportError";
    this.host = host;
  }
}

function ipv4Octets(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.some((n) => n > 255) ? null : parts;
}

function isPrivateIpv4Octets(parts: number[]): boolean {
  const [a, b] = parts as [number, number];
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true; // link-local
  return a === 100 && b >= 64 && b <= 127; // CGNAT / Tailscale
}

/** True for hosts where cleartext stays on the local network or a private VPN. */
export function isLanOrVpnHost(rawHost: string): boolean {
  let host = String(rawHost || "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return false;
  if (host === "localhost") return true;

  const v4 = ipv4Octets(host);
  if (v4) return isPrivateIpv4Octets(v4);

  if (host.includes(":")) {
    if (host === "::1") return true;
    if (host.startsWith("::ffff:")) {
      const mapped = ipv4Octets(host.slice(7));
      return mapped ? isPrivateIpv4Octets(mapped) : false;
    }
    return /^(fc|fd|fe[89ab])/.test(host); // ULA fc00::/7, link-local fe80::/10
  }

  if (!host.includes(".")) return true; // single-label LAN name, e.g. "plexpc"
  return /\.(local|lan|home\.arpa|internal|localdomain|ts\.net)$/.test(host);
}

let allowInsecureRemote = false;

export function getAllowInsecureRemote(): boolean {
  return allowInsecureRemote;
}

/** In-memory flag only; use {@link saveAllowInsecureRemote} to persist. */
export function setAllowInsecureRemoteCache(value: boolean): void {
  allowInsecureRemote = Boolean(value);
}

/** Host of an http:// URL that would breach policy, else null. Pure: takes the override as input. */
export function insecureTransportHost(
  url: string,
  allowOverride: boolean = allowInsecureRemote,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(String(url || "").trim());
  } catch {
    return null; // relative / opaque URLs never leave the app origin
  }
  if (parsed.protocol !== "http:") return null;
  if (isLanOrVpnHost(parsed.hostname)) return null;
  if (allowOverride) return null;
  return parsed.hostname;
}

/** Throws {@link InsecureTransportError} when `url` would send secrets in cleartext off-LAN. */
export function assertSecureTransport(
  url: string,
  allowOverride: boolean = allowInsecureRemote,
): void {
  const host = insecureTransportHost(url, allowOverride);
  if (host !== null) throw new InsecureTransportError(host);
}

async function syncNativePolicy(value: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SecureStore.setNetworkPolicy({ allowInsecureRemote: value });
  } catch (err) {
    console.warn(
      "[transportGuard] native policy sync failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

/** Unique hosts among `urls` that are plain http:// to a non-LAN, non-VPN host (override ignored). */
export function insecureRemoteHosts(urls: string[]): string[] {
  const hosts = new Set<string>();
  for (const url of urls) {
    const host = insecureTransportHost(url, false);
    if (host) hosts.add(host);
  }
  return [...hosts];
}

/**
 * Startup: load the override flag. On the first launch with this policy (flag never stored) an
 * existing install that is *already* configured with plain-http remote URLs keeps working — the
 * override is switched on once, shown in Settings, and flagged on Home until the owner moves to
 * https/VPN. Fresh installs start with the override off.
 */
export async function initTransportPolicy(configuredUrls: string[]): Promise<boolean> {
  let stored: string | null = null;
  try {
    stored = (await Preferences.get({ key: ALLOW_INSECURE_REMOTE_STORAGE })).value ?? null;
  } catch {
    stored = null;
  }
  if (stored === null) {
    await saveAllowInsecureRemote(insecureRemoteHosts(configuredUrls).length > 0);
    return allowInsecureRemote;
  }
  allowInsecureRemote = stored === "1";
  await syncNativePolicy(allowInsecureRemote);
  return allowInsecureRemote;
}

export async function saveAllowInsecureRemote(value: boolean): Promise<void> {
  allowInsecureRemote = Boolean(value);
  await Preferences.set({
    key: ALLOW_INSECURE_REMOTE_STORAGE,
    value: allowInsecureRemote ? "1" : "0",
  });
  await syncNativePolicy(allowInsecureRemote);
}
