package com.arrshub.status;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keystore-backed secret storage for API keys, passwords and the Hub token.
 * Values are AES-256-GCM encrypted by {@link SecretCrypto}; the SharedPreferences file only ever
 * holds ciphertext and is excluded from backup / device transfer.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {
    private static final String PREFS = "arrs_secure_store";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("key required");
            return;
        }
        String stored = prefs().getString(key, null);
        JSObject out = new JSObject();
        if (stored == null) {
            out.put("value", JSObject.NULL);
            call.resolve(out);
            return;
        }
        String plain = SecretCrypto.decrypt(stored);
        if (plain == null) {
            // Key was invalidated (e.g. keystore reset). Drop the unreadable blob; the user re-enters it.
            prefs().edit().remove(key).apply();
            out.put("value", JSObject.NULL);
        } else {
            out.put("value", plain);
        }
        call.resolve(out);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("key and value required");
            return;
        }
        String enc = SecretCrypto.encrypt(value);
        if (enc == null) {
            call.reject("Keystore unavailable");
            return;
        }
        // commit() so a read-back immediately after resolve sees it (migration verifies).
        if (!prefs().edit().putString(key, enc).commit()) {
            call.reject("Could not persist secret");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("key required");
            return;
        }
        prefs().edit().remove(key).commit();
        call.resolve();
    }

    /** Mirrors the Settings "allow insecure HTTP to remote hosts" toggle for native uploads. */
    @PluginMethod
    public void setNetworkPolicy(PluginCall call) {
        boolean allow = Boolean.TRUE.equals(call.getBoolean("allowInsecureRemote", false));
        NetworkPolicy.setAllowInsecureRemote(getContext(), allow);
        call.resolve();
    }
}
