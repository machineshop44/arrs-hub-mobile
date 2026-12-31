/**
 * Build ArrsHubStatus-settings.json from credentials.local.ts for Drive / Pixel.
 * Does not write secrets into git.
 *
 * Usage: node scripts/export-settings-seed.mjs [outPath] [--redacted | --passphrase-stdin]
 *
 * In a terminal the script asks for a passphrase and encrypts the file with the
 * same scheme as the app's full export (PBKDF2-SHA-256, AES-256-GCM); the app can
 * import it. With --redacted, or when there is no terminal and no passphrase, it
 * writes a redacted file (API keys, usernames and passwords blank). It never
 * writes these secrets in plain text.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** WAN base for services that have no explicit URL. Supply via ARRS_REMOTE_HOST; never hard-code. */
const REMOTE = String(process.env.ARRS_REMOTE_HOST || "").trim().replace(/\/+$/, "");
const DEFAULTS = [
  ["sonarr", `${REMOTE}:8989`, true],
  ["radarr", `${REMOTE}:7878`, true],
  ["lidarr", `${REMOTE}:8686`, true],
  ["readarr", `${REMOTE}:8787`, true],
  ["prowlarr", `${REMOTE}:9696`, true],
  ["flaresolverr", `${REMOTE}:8191`, true],
  ["bazarr", `${REMOTE}:6767`, true],
  ["qbittorrent", `${REMOTE}:8079`, true],
  ["sabnzbd", `${REMOTE}:6789/sabnzbd/`, true],
  ["ombi", `${REMOTE}:5000`, true],
  ["tautulli", `${REMOTE}:8181`, true],
  ["fileflows", `${REMOTE}:19200`, true],
  ["fileflows-node", "companion://local", true],
  ["plex", `${REMOTE}:32400`, true],
  ["calibre", `${REMOTE}:8080`, false],
  ["overseerr", `${REMOTE}:5055`, false],
  ["whisparr", `${REMOTE}:6969`, false],
  ["ytarr", `${REMOTE}:8199`, true],
  ["workouts", `${REMOTE}`, true],
];

/** Must match PERSISTED_STORAGE_KEYS in src/settingsTransfer.ts */
const STORAGE_KEYS = {
  services: "arrs-mobile-services-v3",
  moduleOrder: "arrs-mobile-module-order-v1",
  wol: "arrs-mobile-wol-v1",
  pathing: "arrs-mobile-pathing-v1",
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const unknown = args.filter((a) => a.startsWith("--") && a !== "--redacted" && a !== "--passphrase-stdin");
if (unknown.length) {
  console.error("Unknown option. Usage: node scripts/export-settings-seed.mjs [outPath] [--redacted | --passphrase-stdin]");
  process.exit(1);
}
const forceRedacted = args.includes("--redacted");
const fromStdin = args.includes("--passphrase-stdin");
if (forceRedacted && fromStdin) {
  console.error("Use either --redacted or --passphrase-stdin, not both.");
  process.exit(1);
}
const outPath =
  args.find((a) => !a.startsWith("--")) ||
  path.join("G:", "My Drive", "apks", "ArrsHubStatus-settings.json");

const localPath = path.join(root, "src", "credentials.local.ts");
if (!fs.existsSync(localPath)) {
  console.error("Missing src/credentials.local.ts — run npm run sync:keys first");
  process.exit(1);
}

const raw = fs.readFileSync(localPath, "utf8");
const seedMatch = raw.match(/const seed: CredentialSeed = (\{[\s\S]*?\});\s*\n/);
if (!seedMatch) {
  console.error("Could not parse seed from credentials.local.ts");
  process.exit(1);
}
const seed = JSON.parse(seedMatch[1]);

let wol = {
  enabled: false,
  mac: "",
  targetHost: "",
  broadcastIp: "255.255.255.255",
  port: 9,
  homeCidr: "",
  hubUrl: "",
  hubPort: 3000,
  hubPcId: "",
};
const wolMatch = raw.match(
  /export const wolDefaults: Partial<WolSettings> = (\{[\s\S]*?\});/,
);
if (wolMatch) {
  try {
    wol = { ...wol, ...JSON.parse(wolMatch[1]) };
  } catch {
    /* keep defaults */
  }
}

let pathing = { homeBaseUrl: "" };
const pathMatch = raw.match(
  /export const pathingDefaults: Partial<PathSettings> = (\{[\s\S]*?\});/,
);
if (pathMatch) {
  try {
    pathing = { ...pathing, ...JSON.parse(pathMatch[1]) };
  } catch {
    /* keep defaults */
  }
}

const services = DEFAULTS.map(([id, defaultUrl, enabled]) => {
  const extra = seed[id] || {};
  return {
    id,
    url: String(extra.url || (defaultUrl.startsWith(":") ? "" : defaultUrl)).trim(),
    apiKey: String(extra.apiKey || "").trim(),
    username: String(extra.username || "").trim(),
    password: String(extra.password || "").trim(),
    enabled: Boolean(enabled),
  };
});

const bundle = {
  kind: "arrs-hub-status-settings",
  v: 1,
  exportedAt: new Date().toISOString(),
  storageKeys: STORAGE_KEYS,
  services,
  moduleOrder: [],
  wol,
  pathing,
};

// Must match encryptSettingsJson() in src/settingsTransfer.ts.
const MIN_PASSPHRASE_LENGTH = 8;
const PBKDF2_ITERATIONS = 310_000;

function readHidden(question) {
  process.stdout.write(question);
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = "";
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();
    const finish = (err) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stdout.write("\n");
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish();
        if (ch === "\u0003" || ch === "\u0004") return finish(new Error("Cancelled."));
        if (ch === "\u007f" || ch === "\b") value = Array.from(value).slice(0, -1).join("");
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
  });
}

async function choosePassphrase() {
  if (forceRedacted) return null;
  if (fromStdin) return fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  const first = await readHidden("Passphrase to encrypt this settings file (at least 8 characters): ");
  const second = await readHidden("Type the same passphrase again: ");
  if (first !== second) throw new Error("The passphrases did not match.");
  return first;
}

function encrypt(text, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(Buffer.from(passphrase, "utf8"), salt, PBKDF2_ITERATIONS, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    kind: "arrs-hub-status-settings-encrypted",
    v: 1,
    kdf: "PBKDF2-SHA-256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    data: data.toString("base64"),
  };
}

let passphrase;
try {
  passphrase = await choosePassphrase();
  if (passphrase !== null && passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error("Use a passphrase of at least " + MIN_PASSPHRASE_LENGTH + " characters.");
  }
} catch (err) {
  console.error((err instanceof Error ? err.message : String(err)) + " Nothing was written.");
  process.exit(1);
}

const redacted = passphrase === null;
if (redacted) {
  for (const service of bundle.services) {
    service.apiKey = "";
    service.username = "";
    service.password = "";
    // Drop any user:password part embedded in a service URL.
    try {
      const u = new URL(service.url);
      if (u.username || u.password) {
        u.username = "";
        u.password = "";
        service.url = u.toString();
      }
    } catch {
      /* not a URL; leave as is */
    }
  }
}

const plain = JSON.stringify(bundle, null, 2) + "\n";
const json = redacted ? plain : JSON.stringify(encrypt(plain, passphrase), null, 2) + "\n";
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, json, "utf8");

// Local mirror under apks/ (gitignored)
const localOut = path.join(root, "apks", "ArrsHubStatus-settings.json");
fs.mkdirSync(path.dirname(localOut), { recursive: true });
fs.writeFileSync(localOut, json, "utf8");

const wolFilled = Boolean(
  wol.enabled ||
    wol.hubUrl ||
    wol.homeCidr ||
    wol.plex?.mac ||
    wol.downloader?.mac ||
    wol.plex?.targetHost ||
    wol.downloader?.targetHost,
);

console.log("Wrote", outPath);
console.log("Contents:", redacted ? "redacted (no API keys, usernames or passwords)" : "encrypted with a passphrase");
if (redacted) {
  console.log(
    "To include keys, run this script in a terminal without --redacted and enter a passphrase. " +
      "Then import the file in the app: Settings -> Backup & about -> Import settings file. " +
      "You can also use Export / share settings in the app itself.",
  );
}
console.log("Local", localOut);
console.log(
  "With API keys:",
  services.filter((s) => s.apiKey).map((s) => s.id).join(", ") || "(none)",
);
console.log(
  "WOL fields:",
  wolFilled
    ? `enabled=${wol.enabled} plex=${wol.plex?.mac || "(empty)"} dl=${wol.downloader?.mac || "(empty)"} hub=${wol.hubUrl || "(empty)"}:${wol.hubPort || 3000}`
    : "present but empty (not configured on this seed)",
);
console.log("storageKeys:", Object.values(STORAGE_KEYS).join(", "));
console.log("JSON chars:", json.length);
