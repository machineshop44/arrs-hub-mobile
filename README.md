# Arrs Hub Mobile (standalone)

Android status + in-app opener for your *arr stack. **Does not require Arrs Hub**
to be running.

## For Andrew

You do **not** need to run `npm`, Gradle or `cap sync` yourself. The coding agent
makes the edits, builds the APK and publishes it to the Google Drive `apks`
folder, where you install it on the phone.

## What it does

1. **Status** — polls each enabled service (native HTTP in the APK)
2. **Open & edit** — tap a service to open it in-app; use **Browser** if embed is blocked
3. **Settings** — URLs / optional API keys on the device

There is no built-in remote host: enter each service URL in Settings (for example
`http://192.168.1.10:8989` on the LAN, or an `https://` / VPN address when away). Workouts / hub
relay use **Settings → Network → Arrs Hub host + port** (default port `3000`).
If desktop Arrs Hub can’t bind 3000, set `ARRS_HUB_PORT` / `PORT` on the PC and
match that port in the mobile Network settings.

Settings is split into Network, Services, Wake-on-LAN, and Backup & about, with a
search box that finds any setting or service.

**Books & Comics** in Ombi searches and requests ebooks, audiobooks, and comics
through Arrs Hub 1.4.5+ and the Bookarr key saved there. Media Home is off by
default and opens in the browser once enabled.

## Agent / development setup

```bat
npm install
npm test
npm run build
```

For live reload during development (optional): `npm run live:prepare`, then
`npm run dev`, then `npx cap open android` and run on a USB-connected device.
`live:prepare` points Capacitor at `http://localhost:5174` and runs `adb reverse`.

Release / offline APK (no live server): unset live URL, `npm run cap:sync`, then build a **universal** (fat) APK:

```bat
cd android
gradlew.bat :app:assembleDebug
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`  
Copy to Drive (and local `apks/`): `powershell -ExecutionPolicy Bypass -File scripts\publish-apk-to-drive.ps1`  
(or pass `-Build` to assemble + publish). Destination: `G:\My Drive\apks\ArrsHubStatus-<version>(<code>).apk` only (older copies removed).

## Security model (1.0.62)

- **Cleartext policy.** Android's `network_security_config` cannot allow cleartext for "private
  ranges only" (no CIDR support), so the platform permits cleartext and the app enforces the rule
  itself (`src/transportGuard.ts`, mirrored in `NetworkPolicy.java` for native uploads). Plain
  `http://` carrying an API key / token is only sent to localhost, RFC1918, link-local, Tailscale
  (`100.64/10`, `*.ts.net`) and `*.local` / `*.lan` hosts. Anything else must be `https://`, or the
  owner enables **Settings → Network → Allow insecure HTTP to remote hosts** (off on new installs).
- **Secrets at rest.** API keys, passwords, the Hub token and the Photo Dump key live in
  Keystore-backed AES-256-GCM storage (`SecureStore` plugin), not plain SharedPreferences. Existing
  installs migrate once, verified, then the plaintext copy is deleted. The native upload queue
  encrypts its stored headers the same way. Backups and device transfer are fully excluded.
- **No keys in URLs.** Cover/poster images send `X-Api-Key` and render from `blob:` URLs. Tautulli
  uses the header too (`?apikey=` only as a fallback for pre-2.18 servers). SABnzbd has no header
  auth, so its key is posted in the form body; the query form is used only if the server says the
  key is missing. Workout streams keep the Hub token out of the URL when Arrs Hub already signed
  them (`exp` + `sig`); older Hubs still get `hubToken` for external VLC.
- **Settings files.** A full settings export from the app is encrypted with a passphrase.
  `scripts/export-settings-seed.mjs` does the same when run in a terminal; otherwise it writes a
  redacted file without keys, usernames or passwords.
- **TLS.** System trust store only (no user CAs). Certificate pinning is deliberately not used:
  hosts are user-entered and certificates rotate, so a pin would brick the app on renewal.
- **No real hosts in the repo.** Scripts read the WAN host from `ARRS_REMOTE_HOST`; docs and tests use
  the reserved `203.0.113.10`.