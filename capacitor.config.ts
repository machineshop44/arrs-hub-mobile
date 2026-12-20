import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Live reload: set CAPACITOR_LIVE_RELOAD_URL (e.g. http://localhost:5174)
 * before `cap sync`. With USB + `adb reverse tcp:5174 tcp:5174`, the tablet
 * loads Vite and hot-reloads — Andrew never needs to run sync.
 */
const liveUrl = process.env.CAPACITOR_LIVE_RELOAD_URL?.trim();

const config: CapacitorConfig = {
  appId: "com.arrshub.status",
  appName: "Arrs Hub Status",
  webDir: "dist",
  server: {
    androidScheme: "https",
    // Cleartext is only needed for the dev live-reload server; production builds are https-only
    // for the WebView. LAN http to the *arr services goes through native CapacitorHttp, whose policy
    // is android/app/src/main/res/xml/network_security_config.xml (+ src/transportGuard.ts).
    cleartext: Boolean(liveUrl),
    ...(liveUrl ? { url: liveUrl } : {}),
  },
  android: {
    // Native HTTP (CapacitorHttp) is not subject to WebView mixed-content rules, so this stays off.
    allowMixedContent: false,
    // Android 15+ draws edge-to-edge; inset the WebView so UI sits below
    // the status bar / above the nav bar (same idea as Ava's statusBarsPadding).
    adjustMarginsForEdgeToEdge: "force",
    backgroundColor: "#12141c",
  },
};

export default config;
