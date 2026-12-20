package com.arrshub.status;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * AES-256-GCM encryption with a non-exportable Android Keystore key.
 *
 * Replaces the deprecated androidx.security-crypto EncryptedSharedPreferences. The key never
 * leaves the Keystore; only {@code v1:<base64(iv||ciphertext||tag)>} strings are persisted, and
 * those files are excluded from backup / device transfer (see data_extraction_rules.xml).
 */
public final class SecretCrypto {
    private static final String TAG = "SecretCrypto";
    private static final String ALIAS = "arrs_hub_secret_v1";
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    public static final String PREFIX = "v1:";

    private SecretCrypto() {}

    private static synchronized SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance(PROVIDER);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            java.security.Key existing = ks.getKey(ALIAS, null);
            if (existing instanceof SecretKey) return (SecretKey) existing;
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        gen.init(
                new KeyGenParameterSpec.Builder(
                                ALIAS,
                                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
        return gen.generateKey();
    }

    public static boolean isEncrypted(String stored) {
        return stored != null && stored.startsWith(PREFIX);
    }

    /** @return {@code v1:...} ciphertext, or null if the Keystore is unavailable. */
    public static synchronized String encrypt(String plain) {
        if (plain == null) return null;
        try {
            Cipher c = Cipher.getInstance(TRANSFORMATION);
            c.init(Cipher.ENCRYPT_MODE, key()); // Keystore picks a fresh random IV
            byte[] iv = c.getIV();
            byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, out, 0, iv.length);
            System.arraycopy(ct, 0, out, iv.length, ct.length);
            return PREFIX + Base64.encodeToString(out, Base64.NO_WRAP);
        } catch (Exception err) {
            Log.w(TAG, "encrypt failed: " + err.getClass().getSimpleName());
            return null;
        }
    }

    /** @return plaintext, or null if the value is malformed or the key is gone. */
    public static synchronized String decrypt(String stored) {
        if (!isEncrypted(stored)) return null;
        try {
            byte[] raw = Base64.decode(stored.substring(PREFIX.length()), Base64.NO_WRAP);
            if (raw.length <= IV_BYTES) return null;
            Cipher c = Cipher.getInstance(TRANSFORMATION);
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, raw, 0, IV_BYTES));
            byte[] pt = c.doFinal(raw, IV_BYTES, raw.length - IV_BYTES);
            return new String(pt, StandardCharsets.UTF_8);
        } catch (Exception err) {
            Log.w(TAG, "decrypt failed: " + err.getClass().getSimpleName());
            return null;
        }
    }
}
