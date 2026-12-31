/**
 * Decide how a Hub photo-dump setup QR should update stored URLs.
 * LAN (RFC1918) must never become the canonical remote Hub URL.
 */

import { hostFromUrlOrHost, isPrivateIpv4 } from "./pathing";
import { isLanOrVpnHost } from "./transportGuard";
import { normalizeHubPort, splitHubHostAndPort } from "./wol";

export type PhotoDumpSetupApplyPlan = {
  /** Update pathing.homeBaseUrl when set. */
  homeBaseUrl?: string;
  /** Update wol.hubUrl when set. */
  wolHubUrl?: string;
  /** Update wol.hubPort when set. */
  wolHubPort?: number;
  /**
   * Photo-dump service.url:
   * - string → set
   * - "" → clear (fall back to wol.hubUrl)
   * - undefined → leave unchanged
   */
  photoDumpUrl?: string;
};

/**
 * True when host looks like a public/WAN target. Local and private addresses are
 * not public: localhost / loopback, RFC1918, link-local, Tailscale
 * (100.64.0.0/10 and *.ts.net), IPv6 ULA / link-local, single-label LAN names and
 * *.local / *.lan / *.home.arpa / *.internal (same list as the transport guard).
 */
export function isWanHubUrl(raw: string): boolean {
  const host = hostFromUrlOrHost(raw);
  if (!host) return false;
  return !isLanOrVpnHost(host);
}

/**
 * True when a stored Hub address is a remote one worth keeping over a LAN
 * address: public hosts, plus Tailscale (a private VPN, but reachable away from
 * home). Used by QR setup so a LAN QR never replaces a remote Hub address.
 */
export function isRemoteHubUrl(raw: string): boolean {
  const host = (hostFromUrlOrHost(raw) || "").toLowerCase().replace(/\.+$/, "");
  if (!host) return false;
  if (isWanHubUrl(raw)) return true;
  const m = /^100\.(\d{1,3})\./.exec(host);
  if (m && Number(m[1]) >= 64 && Number(m[1]) <= 127) return true;
  return host.endsWith(".ts.net");
}

/** True when host is RFC1918 private IPv4. */
export function isLanHubUrl(raw: string): boolean {
  const host = hostFromUrlOrHost(raw);
  return !!host && isPrivateIpv4(host);
}

/**
 * Prefer wol.hubUrl as the remote canonical when service.url is a LAN address
 * but wol already holds a public Hub URL (defense after a bad LAN QR).
 */
export function preferHubRemoteUrl(
  serviceUrl: string,
  wolHubUrl: string,
): string {
  const svc = String(serviceUrl || "").trim();
  const wol = String(wolHubUrl || "").trim();
  if (isLanHubUrl(svc) && isRemoteHubUrl(wol)) return wol;
  if (!svc && wol) return wol;
  return svc;
}

/**
 * Plan settings updates from a scanned photo-dump setup URL.
 * Always apply the API key separately; this only covers host/URL fields.
 */
export function planPhotoDumpSetupApply(input: {
  scannedUrl: string;
  existingWolHubUrl: string;
  existingPhotoDumpUrl: string;
}): PhotoDumpSetupApplyPlan {
  const { host, port } = splitHubHostAndPort(input.scannedUrl);
  const hubHost = (host || input.scannedUrl.trim()).trim();
  if (!hubHost) {
    return port != null ? { wolHubPort: normalizeHubPort(port) } : {};
  }

  const scannedHost = hostFromUrlOrHost(hubHost);
  const scannedLan = !!(scannedHost && isPrivateIpv4(scannedHost));
  const portUpdate =
    port != null ? { wolHubPort: normalizeHubPort(port) } : {};

  if (scannedLan) {
    const lanBase = `http://${scannedHost}`;
    const pdIsWan = isRemoteHubUrl(input.existingPhotoDumpUrl);
    const wolIsWan = isRemoteHubUrl(input.existingWolHubUrl);

    // Never write LAN into wol.hubUrl. Keep existing WAN photo-dump URL;
    // if wol already holds WAN, clear private photo-dump so preferHubRemoteUrl
    // uses wol; otherwise set LAN photo-dump so LAN-only setups still work.
    return {
      homeBaseUrl: lanBase,
      ...portUpdate,
      ...(pdIsWan ? {} : wolIsWan ? { photoDumpUrl: "" } : { photoDumpUrl: hubHost }),
    };
  }

  // Public / WAN (public IP or hostname): canonical remote Hub.
  return {
    wolHubUrl: hubHost,
    ...portUpdate,
    photoDumpUrl: hubHost,
  };
}
