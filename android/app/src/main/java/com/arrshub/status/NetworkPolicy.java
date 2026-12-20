package com.arrshub.status;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.IOException;
import java.net.URL;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Native mirror of src/transportGuard.ts.
 *
 * Android's network_security_config cannot express "cleartext only to private ranges" (domain
 * entries are hostnames / exact IPs, no CIDR), so the app permits cleartext at the platform level
 * and enforces the LAN-only rule here: secret-bearing http:// requests to a non-LAN, non-VPN host
 * are refused unless the owner explicitly enabled the override in Settings.
 */
public final class NetworkPolicy {
    private static final String PREFS = "arrs_net_policy";
    private static final String KEY_ALLOW_INSECURE_REMOTE = "allowInsecureRemote";
    private static final Pattern IPV4 =
            Pattern.compile("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$");

    private NetworkPolicy() {}

    public static void setAllowInsecureRemote(Context ctx, boolean allow) {
        ctx.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_ALLOW_INSECURE_REMOTE, allow)
                .apply();
    }

    public static boolean allowInsecureRemote(Context ctx) {
        SharedPreferences p =
                ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return p.getBoolean(KEY_ALLOW_INSECURE_REMOTE, false);
    }

    /** localhost, RFC1918, loopback, link-local, CGNAT/Tailscale, ULA IPv6, *.local/.lan/.ts.net. */
    public static boolean isLanOrVpnHost(String rawHost) {
        if (rawHost == null) return false;
        String host = rawHost.trim().toLowerCase(Locale.ROOT);
        if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length() - 1);
        if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
        if (host.isEmpty()) return false;
        if (host.equals("localhost")) return true;

        Matcher m = IPV4.matcher(host);
        if (m.matches()) return isPrivateIpv4(m);

        if (host.indexOf(':') >= 0) { // IPv6 literal
            if (host.equals("::1")) return true;
            if (host.startsWith("::ffff:")) {
                Matcher mapped = IPV4.matcher(host.substring(7));
                return mapped.matches() && isPrivateIpv4(mapped);
            }
            return host.startsWith("fc")
                    || host.startsWith("fd")
                    || host.startsWith("fe8")
                    || host.startsWith("fe9")
                    || host.startsWith("fea")
                    || host.startsWith("feb");
        }

        if (host.indexOf('.') < 0) return true; // single-label LAN name, e.g. "plexpc"
        return host.endsWith(".local")
                || host.endsWith(".lan")
                || host.endsWith(".home.arpa")
                || host.endsWith(".internal")
                || host.endsWith(".localdomain")
                || host.endsWith(".ts.net");
    }

    private static boolean isPrivateIpv4(Matcher m) {
        int a = Integer.parseInt(m.group(1));
        int b = Integer.parseInt(m.group(2));
        int c = Integer.parseInt(m.group(3));
        int d = Integer.parseInt(m.group(4));
        if (a > 255 || b > 255 || c > 255 || d > 255) return false;
        if (a == 10) return true;
        if (a == 127) return true;
        if (a == 192 && b == 168) return true;
        if (a == 172 && b >= 16 && b <= 31) return true;
        if (a == 169 && b == 254) return true;
        return a == 100 && b >= 64 && b <= 127; // CGNAT / Tailscale
    }

    /** Throws if {@code url} would send secrets over cleartext to a non-LAN host. */
    public static void requireSecureTransport(Context ctx, String url) throws IOException {
        final URL parsed;
        try {
            parsed = new URL(url);
        } catch (Exception err) {
            throw new IOException("Invalid upload URL.");
        }
        String protocol = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase(Locale.ROOT);
        if (protocol.equals("https")) return;
        if (!protocol.equals("http")) throw new IOException("Unsupported URL scheme: " + protocol);
        if (isLanOrVpnHost(parsed.getHost())) return;
        if (allowInsecureRemote(ctx)) return;
        throw new IOException(
                "Blocked: this would send your API key over unencrypted http:// to a non-LAN host. "
                        + "Use https:// or a VPN (Tailscale/WireGuard), or enable the insecure-HTTP "
                        + "override in Settings → Network.");
    }
}
