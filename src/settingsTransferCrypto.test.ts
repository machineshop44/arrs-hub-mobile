import { describe, expect, it } from "vitest";
import {
  decryptSettingsJson,
  encryptSettingsJson,
  isEncryptedSettingsFile,
  parseSettingsBundle,
} from "./settingsTransfer";

const plain = JSON.stringify({
  kind: "arrs-hub-status-settings",
  v: 1,
  exportedAt: "2026-12-31T00:00:00Z",
  services: [{ id: "sonarr", url: "http://192.168.1.10:8989", apiKey: "test-key-123", username: "", password: "", enabled: true }],
  moduleOrder: [],
  wol: {},
  pathing: {},
  hubApiToken: "test-hub-token",
});

describe("encrypted settings export", () => {
  it("round-trips with the right passphrase and hides secrets", async () => {
    const enc = await encryptSettingsJson(plain, "correct horse");
    expect(isEncryptedSettingsFile(enc)).toBe(true);
    expect(enc).not.toContain("test-key-123");
    expect(enc).not.toContain("test-hub-token");
    const dec = await decryptSettingsJson(enc, "correct horse");
    expect(parseSettingsBundle(dec).hubApiToken).toBe("test-hub-token");
  });

  it("rejects a wrong passphrase", async () => {
    const enc = await encryptSettingsJson(plain, "correct horse");
    await expect(decryptSettingsJson(enc, "wrong horse")).rejects.toThrow(/wrong passphrase/);
  });

  it("refuses short passphrases", async () => {
    await expect(encryptSettingsJson(plain, "short")).rejects.toThrow(/at least/);
  });

  it("still reads older plain exports", () => {
    expect(isEncryptedSettingsFile(plain)).toBe(false);
    expect(parseSettingsBundle(plain).services[0].apiKey).toBe("test-key-123");
  });

  it("rejects tampered parameters", async () => {
    const enc = JSON.parse(await encryptSettingsJson(plain, "correct horse"));
    enc.iterations = 1;
    await expect(decryptSettingsJson(JSON.stringify(enc), "correct horse")).rejects.toThrow(/Unsupported/);
  });
});
