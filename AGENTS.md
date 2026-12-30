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

- Only change this repo. Never edit `C:\Users\machi\Desktop\Arrs-Hub` or any other app's repo or data, and don't let a subagent do it either. Reading those repos to check an API is fine.
- When something needs a Hub change, write a short prompt Andrew can paste into the Hub agent's chat. Longer proposals go in `G:\My Drive\audits\`.
- Keep the source in `C:\Users\machi\Desktop\Arrs-Hub-Mobile`. Google Drive gets installers only.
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
