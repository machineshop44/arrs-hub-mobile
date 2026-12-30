import { CATEGORY_LABELS, type ServiceConfig } from "./services";

export type SettingsPage = "network" | "services" | "wake" | "about";

export const SETTINGS_PAGES: { id: SettingsPage; title: string; subtitle: string }[] = [
  {
    id: "network",
    title: "Network",
    subtitle: "How this phone reaches Arrs Hub and your home network.",
  },
  {
    id: "services",
    title: "Services",
    subtitle: "Addresses and sign-ins for each app on Home.",
  },
  {
    id: "wake",
    title: "Wake-on-LAN",
    subtitle: "Wake your PCs from Home.",
  },
  {
    id: "about",
    title: "Backup & about",
    subtitle: "Move your setup to another device and check the app version.",
  },
];

/** Cards on each page, with the words that should find them. */
export const SETTINGS_CARDS = {
  "hub-connection": {
    page: "network",
    title: "Arrs Hub",
    words: "hub host port address url connection relay",
  },
  "hub-keys": {
    page: "network",
    title: "Hub keys",
    words: "hub api token qr scan setup photo dump key auth",
  },
  "home-network": {
    page: "network",
    title: "Home network",
    words: "home lan base url wifi wi-fi cidr subnet remote path",
  },
  security: {
    page: "network",
    title: "Security",
    words: "allow insecure http remote hosts https vpn tailscale cleartext",
  },
  "wake-main": {
    page: "wake",
    title: "Wake-on-LAN",
    words: "wol wake magic packet relay",
  },
  "wake-plex": { page: "wake", title: "Plex PC", words: "plex mac address host ip wake" },
  "wake-downloader": {
    page: "wake",
    title: "Downloader PC",
    words: "downloader mac address host ip wake",
  },
  "wake-advanced": {
    page: "wake",
    title: "Advanced",
    words: "broadcast ip udp port hub pc id advanced",
  },
  backup: {
    page: "about",
    title: "Backup & transfer",
    words: "backup transfer export import apk share settings file",
  },
  about: { page: "about", title: "About", words: "about version build app" },
} satisfies Record<string, { page: SettingsPage; title: string; words: string }>;

export type SettingsCardId = keyof typeof SETTINGS_CARDS;

export function matchesQuery(query: string, ...fields: string[]): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = fields.join(" ").toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function matchingCards(query: string): SettingsCardId[] {
  return (Object.keys(SETTINGS_CARDS) as SettingsCardId[]).filter((id) => {
    const card = SETTINGS_CARDS[id];
    const page = SETTINGS_PAGES.find((p) => p.id === card.page)!;
    return matchesQuery(query, card.title, card.words, page.title);
  });
}

export function matchingServices(query: string, services: ServiceConfig[]): ServiceConfig[] {
  return services.filter((s) =>
    matchesQuery(
      query,
      s.name,
      s.id,
      s.url,
      CATEGORY_LABELS[s.category] ?? "",
      s.auth === "apiKey" ? "api key" : s.auth === "userPass" ? "username password" : "",
      "services",
    ),
  );
}

export function settingsPageTitle(page: SettingsPage): string {
  return SETTINGS_PAGES.find((p) => p.id === page)?.title ?? "Settings";
}
