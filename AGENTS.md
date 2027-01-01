# Arrs Hub Mobile agent guide and handoff

Last updated: 2026-12-29. Update the "Current state" and "Pending work" sections whenever you finish or add work.

## What this repo is

- **Arrs Hub Status** is the Android app for Andrew's media stack. It is built with Capacitor 7, React 19, and Vite, plus custom Java plugins. The app id is `com.arrshub.status`.
- The owner is Andrew. The GitHub remote is `machineshop44/arrs-hub-mobile` on `master`. **This repo is public.**
- The app talks to the *arr services directly and uses **Arrs Hub** on the Plex PC for status, Workouts, Photo Dump, Wake-on-LAN relay, and book search.
- **Arrs Hub Companion** is a separate Windows app on the downloader PC. Mobile only shows its status.
- Mobile has its own version numbers (1.0.x). The version on the Hub chip is the Hub's version.

## Rules

### Scope

- Only change this repo. Never edit the Arrs Hub desktop repo (a sibling checkout) or any other app's repo or data, and don't let a subagent do it either. Reading those repos to check an API is fine.
- When something needs a Hub change, write a short prompt Andrew can paste into the Hub agent's chat. Longer proposals go in `G:\My Drive\audits\`.
- Keep the source in this repository folder. Google Drive gets installers only.
- Andrew does not run npm or Gradle. The agent builds and publishes.

### Secrets and security

- Never put real API keys, tokens, passwords, or Andrew's public IP in the repo, tests, docs, or chat replies. Use `203.0.113.10` for example addresses and generated values for test secrets.
- `src/credentials.local.ts` holds live credentials. It is gitignored and is only loaded by `src/devSeed.ts` during `npm run dev`. It must never end up in an APK.
- Service defaults in `src/services.ts` stay empty. Scripts read the remote host from `ARRS_REMOTE_HOST`.
- Store secrets through `src/secureStorage.ts` and `src/serviceSecrets.ts`, which use the Android Keystore. Register the SecureStore plugin only once.
- Send requests through `src/http.ts` so `src/transportGuard.ts` applies. Keep `NetworkPolicy.java` in step with that policy. Plain HTTP with a secret is allowed only on LAN and VPN addresses unless the user turns on the override in Settings → Network.
- Keep keys out of URLs. Use headers, the image loader in `src/mediaUrl.tsx`, and the SABnzbd form-body request. Keep the existing fallbacks for older servers.
- Don't add TLS certificate pinning. Hosts are user-entered and certificates rotate.
- Keep Android backup and device transfer disabled.
- Never break the logins on an existing install. Keep service ids and stored setting keys stable, or migrate them.
- Rotating keys is Andrew's job.

### Versioning

- Bump the patch version for every release. Keep `package.json`, `package-lock.json`, and `android/app/build.gradle` (`versionName` and `versionCode`) in sync.
- `src/version.ts` reads `package.json` and holds the display name and `v1` label. Show the version in the header, the footer, Settings, and the document title.
- Change `v1` only for a new product generation.

### Product decisions to keep

- Alerts go through Hub's Discord webhooks. Don't add ntfy or push alerts. `POST_NOTIFICATIONS` is only for Photo Dump uploads.
- The Health chip watches only the C: and N: drives and ignores individual indexer failures. It still warns when an app has no usable indexers.
- Ombi searches movies and TV in one box. Requests ask for the root folder and, for TV, the seasons. Music stays album-only. Pending approvals live on the Home Ombi chip.
- Books & Comics goes through Hub's Bookarr routes and doesn't send a Bookarr address, so Hub uses its own.
- Media Home is off by default and opens in the browser.
- Hub-only features such as auto-install settings and the Discord summary stay on Hub.
- The setup QR is `arrs-hub-photo-dump://v1?url=…&key=…&token=…`. The Photo Dump key and the Hub API token are separate secrets.
- Settings is split into Network, Services, Wake-on-LAN, and Backup & about. Add new settings to `src/settingsNav.ts` so search finds them. Keep the Network page name, because many messages point to it.

### UI

- Use `ConfirmDialog` for confirmations and wrap panels in `ErrorBoundary`.
- Panels stay mounted through `KeepAliveHost`. A hidden panel must not take the Android back button, so gate its handler in `src/androidBack.ts` on whether the panel is active.
- Keep touch targets at 48px and text readable on a phone.

## Shipping

1. Run `git fetch` and check `G:\My Drive\apks\` for a newer build made elsewhere. The new version must be higher than both.
2. Bump the version.
3. Run `npm test` and `npm run build`.
4. Check UI changes in a browser. Use `npm run preview` on the production build with a fake Hub, because `npm run dev` loads the live credentials.
5. Make sure `CAPACITOR_LIVE_RELOAD_URL` is unset, then run `npm run cap:sync`.
6. In `android`, run `.\gradlew.bat assembleDebug`.
7. Scan `android/app/src/main/assets/public` to confirm the new version is there and no live keys or public IP are.
8. Run `powershell -ExecutionPolicy Bypass -File .\scripts\publish-apk-to-drive.ps1`. Add `-Install` when a phone is connected over USB.
9. Commit and push to `master`. Git has no author set here, so use `git -c user.name=machineshop44 -c user.email=machineshop44@users.noreply.github.com commit` without changing the git config.
10. Report the Drive path and the SHA-256 of the APK.

This PC intercepts TLS. Set `$env:NODE_OPTIONS='--use-system-ca'` for npm and `$env:GRADLE_OPTS='-Djavax.net.ssl.trustStoreType=Windows-ROOT'` for Gradle. adb is at `$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe`.

## Where things live

- `src/App.tsx`: navigation, Home modules, and status polling.
- `src/services.ts`, `src/icons.tsx`, `src/probe.ts`, `src/companionStatus.ts`: the service list, icons, and status checks. A new service needs all of these plus a module entry in `App.tsx`.
- `src/HomeStatusChips.tsx`: the status chips on Home.
- `src/SettingsPanel.tsx`, `src/settingsNav.ts`: Settings.
- `src/*Panel.tsx` and `src/*Api.ts`: one screen and API client per feature.
- `src/wol.ts`, `src/pathing.ts`: the Hub address, Wake-on-LAN, and home/away switching.
- `src/photoDump*`: Photo Dump, the setup QR, and background sync.
- `android/app/src/main/java/`: native plugins for secure storage, Photo Dump uploads, VLC playback, the home-screen widget, and APK sharing.

## Current state

- The latest release is **1.0.66** (`a3c6e4a`). It added Bookarr, Media Home, Books & Comics in Ombi, and the redesigned Settings. All 100 tests passed.
- APK: `G:\My Drive\apks\ArrsHubStatus-1.0.66(66).apk`, SHA-256 `7BEA95A543224B3CF54F1CF49EB7373C0E5855AE41C67802CD3E681DC7AD2AD3`.
- Mobile is aligned with Arrs Hub 1.4.5. 1.0.64 and 1.0.65 were never in this repo. A cloud agent published a 1.0.65 APK on 2026-12-28 without pushing its source, and 1.0.66 replaces it.

## Pending work

### 1. Test on the phone

1.0.63 and 1.0.66 have not been tested on a device. 1.0.66 was checked in a browser against a fake Hub. After installing on the Pixel, check:

- Saved services and keys are still there.
- Settings navigation, including the Android back button.
- Books & Comics search and a request through the real Hub.
- Media Home opening in the browser, once it is enabled.
- Downloads, so SABnzbd is queried.
- A workout playing in VLC, a Photo Dump upload, and posters loading in Sonarr.

### 2. Follow Hub 1.4.6

Hub 1.4.6 was in progress and unreleased when this was written. Once it ships:

- Mobile points people to "Hub Settings → Photo dump" in `src/photoDumpApi.ts`, `src/PhotoDumpQrScan.tsx`, and `src/PhotoDumpPanel.tsx`. Change those to "Hub Settings → Mobile & Photo dump".
- Hub now reports `up: null` while an app is updating. Mobile then probes that app directly and may show it as down. Consider showing Hub's updating message instead.
- Review the final Hub diff for anything else that affects mobile.

### 3. Smaller fixes

- `isWanHubUrl` in `src/photoDumpSetupApply.ts` treats localhost, Tailscale, and `.local` addresses as public, so they can trigger the public-address warning. Be careful changing it, because QR setup also uses it to choose the remote Hub address.
- `resolvePlaylistUrl` in `src/workoutsApi.ts` drops the `exp` and `sig` signature when Hub returns a localhost media URL.
- The workout auth error in `src/WorkoutsPanel.tsx` still says streams carry `hubToken`, which is out of date for signed URLs.
- Phones that ran 1.0.65 may have Bookarr turned off, because that build disabled it by default. The Ombi Books & Comics tab still works.
- `README.md` still describes the early tablet live-reload setup and could be refreshed.

### 4. Optional cleanup

- Split `PhotoDumpPanel.tsx`, `HomeStatusChips.tsx`, and `ArrPanel.tsx` the next time a feature touches them.
- Long lists are not virtualized, and the JavaScript bundle is one large chunk.

### 5. Andrew's items

Leave these alone unless Andrew asks.

- Move remote access to HTTPS or a VPN such as Tailscale, then turn off the insecure HTTP override in Settings → Network.
- Rotate the keys that were sent over plain HTTP.
- Remove `G:\My Drive\apks\ArrsHubStatus-settings.json` when the phone no longer needs it.
- Decide whether to rewrite old git history that still contains the public IP.
- To open Bookarr's or Media Home's own page from the phone, those apps must accept connections from other devices.

## Code audit + pen test findings (2026-12-30)

Scope/method: static, ground-up review of the full tree as fetched 2026-12-30 (Capacitor 7 + React 19 Android app, custom Java plugins, Photo Dump, Workouts, *arr panels). No code was run, installed, or built (execution-risk check on fetched content; static audit only), no live service was attacked, and no secret values are printed here. No real secrets, keys, or public IPs were found in the repo — examples use `203.0.113.10`, live credentials are gitignored (`src/credentials.local.ts`), and the existing security model (Keystore AES-256-GCM secrets, transport guard, backup exclusion, keys-out-of-URLs) is genuinely well built. Counts: **Critical 0, Important 4, Minor 6.**

### Important

1. **Settings export/share is a plaintext bundle of every secret** — `src/settingsTransfer.ts:55-70,88-94,142-152` (all service API keys/passwords + Photo Dump key + Hub token in one JSON), shared via `shareJsonFile` (`src/settingsTransfer.ts:74-83`); `scripts/export-settings-seed.mjs:46` writes the same shape to `G:\My Drive\apks\ArrsHubStatus-settings.json`. Impact: one shared file or one Drive-folder compromise hands over the whole stack, and the redacted variant (`redactSettingsBundle`, `src/settingsTransfer.ts:155-166`) only helps if it is the one chosen. The QR setup payload has the same property by design (`src/photoDumpSetupQr.ts:10-17` — key + token in a scannable code). Fix: encrypt exports with a passphrase (or at minimum default the share sheet to redacted and make "include keys" a separate, warned step), name the Drive file as sensitive, and treat setup QRs like passwords (don't screenshot/share them).
2. **Shipped APK is a debug build** — `README.md` release instructions and `AGENTS.md` shipping steps use `gradlew assembleDebug`; `android/app/build.gradle` defines a release type with minify/shrink but no signing config. Impact: debug builds are debuggable (`run-as` access to app data on a connected PC), signed with the public debug key (anyone can sign a look-alike "update" Android accepts), and published to Drive + shareable in-app (`src/apkShare.ts:28-32`). For a family-distributed app holding this many keys, that is the softest link. Fix: one real release keystore (out of git), `assembleRelease` for anything leaving the build PC, publish the signing-cert fingerprint with the APK hash, and confirm `android:debuggable` is false in the shipped artifact.
3. **Cleartext is permitted platform-wide; the LAN-only rule is app-enforced and grandfathered on** — `android/app/src/main/res/xml/network_security_config.xml:20` (`cleartextTrafficPermitted="true"`), policy in `src/transportGuard.ts:52-115` mirrored in `NetworkPolicy.java`, auto-enable for existing remote-http installs at `src/transportGuard.ts:138-164`. The reasoning is documented and the guard is thorough (RFC1918/CGNAT/ULA/link-local/`*.ts.net`), but two soft spots remain: single-label hostnames and `*.local`/`*.lan`/`*.internal` are trusted by name, so DNS spoofing/search-domain tricks on a hostile network can redirect "LAN" traffic; and the grandfather clause means an old remote-http config silently keeps sending keys in cleartext until the owner notices the banner. Fix: keep the guard, but expire the grandfather override (re-prompt after N days / on version bump), show the insecure-host list persistently in Settings → Network (not only a Home banner), and prefer IP/Tailscale names over bare hostnames in docs.
4. **In-app WebView opens arbitrary service/OAuth pages with broad capabilities** — `src/WebPanel.tsx:76-92` (`openWebView` with `enableGooglePaySupport: true`, popups kept in-app), desktop fallback iframe without `sandbox` at `src/WebPanel.tsx:196-206`. Impact: a compromised or impersonated service page runs in a WebView that shares the app's network position (LAN reachability) — the classic SSRF-by-browser position — and Google Pay support is attack surface this app does not need. Fix: drop `enableGooglePaySupport` unless a service actually needs it, add `sandbox` (with the minimum `allow-*` set) to the desktop iframe, and keep the "open externally" escape hatch visually distinct so credential entry happens in the system browser where possible.

### Minor

5. **Broad media permissions + delete-after-verify** — `AndroidManifest.xml` requests `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, camera, foreground-service dataSync, notifications; Photo Dump can delete originals after upload verification. Permissions match features, but the blast radius of a bug is the family photo library. Fix: keep delete behind the existing confirm + verify, log deletions with counts, and re-check that auto-backup scope (camera folder/month) cannot widen silently via imported settings.
6. **Secrets still appear in URLs in legacy fallbacks** — Tautulli `?apikey=` fallback for pre-2.18 servers (`src/tautulliApi.ts:7,23`), SABnzbd query fallback, workout stream `hubToken` for older Hubs (documented in `README.md` security model). Each is justified and guarded, but URL secrets land in server/proxy logs. Fix: surface a one-time "your Tautulli is old enough to need key-in-URL" hint so the fallback can be retired by upgrading, and delete fallbacks when the fleet is current.
7. **Browser/dev build stores secrets in plain Preferences** — `src/secureStorage.ts:31-58` (`arrs-secure-web:` prefix fallback). Documented as dev-only and `devSeed.ts` correctly refuses to load live credentials outside `import.meta.env.DEV` — but a production web build served anywhere would silently use the weak store. Fix: hard-fail (or loud banner) when not on native platform in a production build.
8. **Dependency/toolchain drift** — `package.json`: Capacitor 7.4, Vite 6, React 19.0, TypeScript 5.7, `@capgo/inappbrowser` 7.29, `capacitor-udp-socket` 7.0; Gradle wrapper 8.11.1 (`android/gradle/wrapper/gradle-wrapper.properties`) with no `distributionSha256Sum`, no Gradle dependency verification, `libvlc-all 3.7.5` native payload. Nothing known-bad from manifests alone, but this is a public repo whose APK holds many keys — stale WebView/HTTP plugins are the risk. Fix: scheduled `npm audit` + Capacitor/Vite bumps, add wrapper checksum, pin/verify Maven deps where practical.
9. **`.gitignore` leaves keystore patterns commented out** — `android/.gitignore:56-58` (`#*.keystore` is a comment). No keystore is in the repo today; once Important #2 creates a real one, this becomes a live footgun. Fix: uncomment `*.keystore`/`*.jks` and add `keystore.properties` at root `.gitignore` too.
10. **Error/log hygiene is good, with small leaks of context** — native logs include content URIs and stream URLs are redacted (`ExternalPlayerPlugin.java:105,201` — good), but Photo Dump logs full media URIs (`PhotoDumpUploader.java:280`). Low risk on a personal device; still, logcat is readable by other tooling with ADB. Fix: log counts/hashes instead of URIs in release builds.

### UI review — grade B+ (code-only; screenshots in `assets/` were listed but not visually verified)

Strengths: consistent dark design system (`src/index.css` variables, 3243 lines — large but coherent), 44px top-bar targets, safe-area/edge-to-edge handling, settings search + split Network/Services/WOL/Backup, `ConfirmDialog` + `ErrorBoundary` conventions, `aria-live` status/reconnect banners, focus-visible styles in key spots. It drives like a purpose-built remote, not a web page in a shell. Top fixes: (1) density — Home chips + panels carry a lot of state; add a compact "needs attention only" filter so failures are not hunted among green chips; (2) focus-visible coverage is spotty (only a few selectors in `src/index.css:325,609,3158`) — one global `:focus-visible` rule for keyboard/DPad use on tablet/TV; (3) text sizes: muted secondary text (`--muted: #9aa3b5` on `--bg0: #12141c`) is fine indoors, marginal in glare — bump chip sublabels a step; (4) WebPanel loading state can sit on "Opening…" with page-load errors deliberately ignored (`src/WebPanel.tsx:68-72`) — add a timed "still loading — open externally?" affordance; (5) settings export/share needs the security copy from Important #1 at the button, not only in docs.

### Keep or abandon? — Keep

Alternatives are real: nzb360 (Android, most complete *arr controller, paid unlock), Dashboarr (free, open source, iOS+Android, 25+ services), Arrcade, Ruddarr/Helmarr (iOS), Organizr/Homarr/Homepage (web dashboards), LunaSea (archived Apr 2025; Zagreus fork). For generic Sonarr/Radarr/Prowlarr control, nzb360 or Dashboarr would replace a chunk of this app with maintained code. But the point of this app is the parts none of them have: Arrs Hub integration (status, Workouts, Bookarr/Books & Comics, companion), Photo Dump backup with delete-after-verify, Wake-on-LAN relay + widget, dual-path LAN/remote switching, and family-tablet behaviour tuned to this house. Replacing it would mean keeping a custom app anyway for Hub/Photo Dump/WOL and running a second app for the *arrs — more surface, not less. Verdict: **keep** — it is a niche personal integration tool, not a duplicate. Narrow only at the edges: if a panel (e.g. a generic *arr screen) becomes maintenance-heavy, link out to the service web UI (already supported) instead of reimplementing it, and spend the saved effort on the release-signing and export-encryption fixes above.

## 2026-12-31 safe-fix pass

Branch `fix/2026-12-31-safe-pass`. Version not bumped (no APK published from this pass).

1. `isWanHubUrl` — DONE: localhost, loopback, Tailscale (100.64.0.0/10, `*.ts.net`), `.local` and other LAN/VPN names are no longer treated as public (uses the transport guard's `isLanOrVpnHost`). QR setup and `preferHubRemoteUrl` now use a new `isRemoteHubUrl`, which still counts Tailscale addresses as remote, so a LAN QR never replaces a Tailscale Hub address. Tests added.
2. `resolvePlaylistUrl` — DONE: when a localhost hub media URL is rewritten to the reachable Hub address, the `exp` / `sig` query (and any other params) is kept. Test added.
3. Workout auth error in `WorkoutsPanel.tsx` — DONE: the out-of-date `hubToken` wording now explains that newer Hub versions sign streams with a short-lived link.
4. README — DONE: removed the old tablet live-reload description; describes agent builds and optional live reload.
5. Keystores — DONE: `android/.gitignore` now ignores `*.jks`, `*.keystore` and `keystore.properties`; same patterns added to the root `.gitignore`.
6. Cleartext — STILL NEEDS WORK (platform limit): Android's network security config can only name exact hosts or IP literals, not ranges, so cleartext cannot be limited to LAN/Tailscale there without breaking user-entered LAN addresses. It stays permitted at platform level, and the app-level guard (`transportGuard.ts`, `NetworkPolicy.java`) still refuses secret-bearing HTTP outside LAN/VPN. Google Pay in the WebView — DONE: `enableGooglePaySupport` set to false. Note: in this plugin version that flag also enables in-app popup windows, so check Plex/Ombi sign-in popups on the phone.
7. Settings export encryption — DONE: the full export is encrypted with a user passphrase (PBKDF2-SHA-256, 310k iterations, AES-256-GCM) and saved as `ArrsHubStatus-settings-encrypted.json`. Import asks for the passphrase for encrypted files and still accepts older plain exports. The redacted export (no keys) stays plain. Tests added.
8. Local Windows paths — DONE: removed from AGENTS.md and `scripts/generate_app_icons.py` (paths are now relative to the repo; `ARRS_HUB_ICON` can override the source icon).

Not done on purpose: the "Photo dump" → "Mobile & Photo dump" rename (waits for Hub 1.4.6) and release signing.

Checks: `npm test` 108 passed (8 new), `npm run build` OK, `gradlew assembleDebug` OK.

### Follow-up (2026-12-31, branch `fix/2026-12-31-followup`)

- `scripts/export-settings-seed.mjs` (writes `ArrsHubStatus-settings.json` to Google Drive `apks` and a local copy in `apks/`) — DONE: it no longer writes API keys, usernames or passwords in plain text. In a terminal it asks for a passphrase (hidden) and encrypts the file with the same scheme as the app's full export, so the app can import it. With `--redacted`, or when run without a terminal, it writes a redacted file and prints how to make an encrypted one. Tests added in `src/exportSettingsSeed.test.ts`. `scripts/sync-credentials-from-hub.mjs` is unchanged: it writes only the local gitignored `src/credentials.local.ts` used by `npm run dev`.

### Still open

1. **Debug-signed APKs:** shipped APKs are still debug builds signed with the public debug key. Release signing needs Andrew's own keystore; none was created here, and signing was not changed.
2. **Previously exported plain settings:** files written by the old seed script (for example Google Drive `apks/ArrsHubStatus-settings.json`) remain readable until overwritten or deleted by Andrew, and keys in them may need rotating.
3. **Cleartext platform setting:** Android still permits plain HTTP at platform level (see item 6 above); the app's transport guard enforces LAN/VPN only.
4. **"Photo dump" rename:** still waiting, and not part of this follow-up.
5. **Not installed yet:** no version bump or APK was published for these fixes; they reach the phone with the next build.
6. **Check on the phone:** imported/exported encrypted settings, and Plex/Ombi sign-in popups with Google Pay support turned off.

## Repo layout

`master` is the default branch and the single source of truth. Do fixes on a short-lived branch, open a pull request into `master`, and delete the branch once merged.

## 2026-12-31 branch cleanup addendum

- Removed from GitHub on 2026-12-31: `feature/mobile-status`, `fix/2026-12-31-followup` and `fix/2026-12-31-safe-pass`.
- `master` is the default branch and is now the single source of truth.

## Still open — complete list addendum (juno, 2026-12-31)

Completing the still-open list from the Dec 30 audit (Grok's doc update did not land before its weekly limit). Items 1–6 above still stand; also:

- STILL NEEDS WORK — Setup QR still carries key + token in a scannable code (audit Important 1 remainder): treat like a password; warn before display, don't screenshot/share.
- STILL NEEDS WORK — Insecure-HTTP grandfather override (audit Important 3 remainder): existing remote-http installs auto-keep cleartext; expire the override (re-prompt on version bump) and show insecure-host list persistently in Settings → Network. Single-label/*.local/*.lan/*.internal hostnames trusted by name.
- STILL NEEDS WORK — Desktop iframe has no `sandbox` (audit Important 4 remainder; Google Pay support now off): add sandbox with minimum allow-* set; keep credential entry in system browser where possible.
- STILL NEEDS WORK — Minor 5: broad media permissions + Photo Dump delete-after-verify; log deletions with counts, ensure auto-backup scope can't widen via imported settings.
- STILL NEEDS WORK — Minor 6: secrets in URLs in legacy fallbacks (Tautulli/SABnzbd query keys, workout hubToken); surface upgrade hint, retire fallbacks when fleet current.
- STILL NEEDS WORK — Minor 7: browser/dev build stores secrets in plain Preferences; hard-fail or loud banner in production web builds.
- STILL NEEDS WORK — Minor 8: dependency/toolchain drift (Capacitor/Vite/Gradle wrapper without checksum); scheduled npm audit + bumps, wrapper SHA-256.
- STILL NEEDS WORK — Minor 10: Photo Dump logs full media URIs; log counts/hashes in release builds.
- Note: audit Minor 9 (keystore gitignore) is DONE in the safe-fix pass.

## 2027-01-01 Audit status (complete)

Checked against the current code on the default branch (static reading; no new build or on-device test). This section supersedes earlier status lists where they differ; earlier sections are kept as history. An item that is only partly fixed is marked **STILL OPEN**.

### Audit findings (2026-12-30)
- **Important 1 — Settings export/share and setup QR — STILL OPEN (partly fixed in PR #2 and PR #3):** full in-app exports (PR #2) and the Drive seed script (PR #3) now encrypt secrets with a passphrase or write redacted files; the setup QR still carries the Photo Dump key and Hub token and should carry a clear password-like warning.
- **Important 2 — Shipped APK is a debug build — STILL OPEN:** documentation and the Drive publishing script still use `assembleDebug`, and there is no release signing config; create a private release keystore and distribute signed release builds.
- **Important 3 — Cleartext permitted platform-wide — STILL OPEN:** Android still permits cleartext, guarded by app code; single-label and local hostnames are trusted by name, and the grandfathered remote-HTTP override does not expire. Settings already lists the affected hosts while the override is on.
- **Important 4 — WebView capabilities — STILL OPEN (partly fixed in PR #2):** Google Pay support is now off, but the desktop iframe has no `sandbox`, and in-app navigation still keeps service and sign-in pages inside the app.
- **Minor 5 — Broad media permissions and delete-after-verify — STILL OPEN:** deletion still happens only after verification and an Android confirmation, and settings import does not change auto-backup scope; a separate deletion-count log is still missing.
- **Minor 6 — Secrets in URLs in legacy fallbacks — STILL OPEN:** Tautulli and SABnzbd can still fall back to putting keys in URLs, and older Hubs use `hubToken` stream URLs; add an upgrade hint and retire the fallbacks when no longer needed.
- **Minor 7 — Browser build stores secrets in plain Preferences — STILL OPEN:** non-native builds still use the plain `arrs-secure-web:` store without failing or warning in a production web build.
- **Minor 8 — Dependency/toolchain drift — STILL OPEN:** Capacitor 7, Vite 6 and Gradle 8.11.1 remain; the Gradle wrapper has no checksum, and there is no dependency verification file or scheduled audit.
- **Minor 9 — Keystore gitignore patterns — FIXED (PR #2):** the root `.gitignore` and `android/.gitignore` now ignore `*.jks`, `*.keystore` and `keystore.properties`.
- **Minor 10 — Photo Dump logs full media URIs — STILL OPEN:** `PhotoDumpUploader.java` still writes full media URIs to Android logs; log counts or hashes in release builds.

### UI review (2026-12-30)
- **UI 1 — Home density — STILL OPEN:** add a "needs attention only" filter for Home chips and panels.
- **UI 2 — Focus-visible coverage — STILL OPEN:** only a few selectors have `:focus-visible` styles; add a global rule for keyboard and D-pad use.
- **UI 3 — Muted text and chip sublabels — STILL OPEN:** `--muted` is unchanged; increase chip sublabel size and check readability in bright light.
- **UI 4 — WebPanel loading state — STILL OPEN:** page-load errors are still ignored, and there is no timed "still loading — open externally?" prompt.
- **UI 5 — Security copy at the export button — FIXED (PR #2):** the text beside the export controls explains that the full export is encrypted and the redacted export leaves out keys.

### Other follow-ups
- STILL OPEN — Previously exported plain-text settings: Andrew removed the old Drive copy on 2026-12-31; consider rotating the keys that were in it, and check for any other old plain copies.
- STILL OPEN — "Photo dump" → "Mobile & Photo dump" rename waits for Hub 1.4.6.
- STILL OPEN — Build and publish a new APK, then test encrypted export/import and Plex/Ombi sign-in popups on the phone.
