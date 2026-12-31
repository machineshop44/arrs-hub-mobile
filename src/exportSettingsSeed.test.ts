import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decryptSettingsJson, isEncryptedSettingsFile, parseSettingsBundle } from "./settingsTransfer";

const fsMod = "node:fs";
const osMod = "node:os";
const pathMod = "node:path";
const childMod = "node:child_process";
const procMod = "node:process";
const fs = (await import(/* @vite-ignore */ fsMod)) as any;
const os = (await import(/* @vite-ignore */ osMod)) as any;
const path = (await import(/* @vite-ignore */ pathMod)) as any;
const child = (await import(/* @vite-ignore */ childMod)) as any;
const proc = ((await import(/* @vite-ignore */ procMod)) as any).default;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arrs-seed-"));

beforeEach(() => {
  fs.rmSync(path.join(tmp, "apks"), { recursive: true, force: true });
  fs.rmSync(path.join(tmp, "out", "settings.json"), { force: true });
  fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
  fs.copyFileSync(
    path.join(proc.cwd(), "scripts", "export-settings-seed.mjs"),
    path.join(tmp, "scripts", "export-settings-seed.mjs"),
  );
  const seed = {
    sonarr: {
      url: "http://192.168.1.10:8989",
      apiKey: "fake-sonarr-secret",
      username: "fake-user",
      password: "fake-password",
    },
  };
  fs.writeFileSync(
    path.join(tmp, "src", "credentials.local.ts"),
    "const seed: CredentialSeed = " + JSON.stringify(seed) + ";\n",
  );
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function run(extra: string[], input?: string) {
  const out = path.join(tmp, "out", "settings.json");
  return child.spawnSync(
    proc.execPath,
    [path.join(tmp, "scripts", "export-settings-seed.mjs"), out, ...extra],
    { encoding: "utf8", input: input ?? "" },
  );
}

function outputs(): string[] {
  return [
    fs.readFileSync(path.join(tmp, "out", "settings.json"), "utf8"),
    fs.readFileSync(path.join(tmp, "apks", "ArrsHubStatus-settings.json"), "utf8"),
  ];
}

describe("export-settings-seed script", () => {
  it("writes redacted files without a terminal or passphrase", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("To include keys");
    for (const text of outputs()) {
      expect(text).not.toContain("fake-sonarr-secret");
      expect(text).not.toContain("fake-password");
      expect(text).not.toContain("fake-user");
      const b = parseSettingsBundle(text);
      expect(b.services.find((s) => s.id === "sonarr")?.url).toBe("http://192.168.1.10:8989");
    }
  });

  it("writes an encrypted file the app can decrypt", async () => {
    const r = run(["--passphrase-stdin"], "test passphrase\n");
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("fake-sonarr-secret");
    for (const text of outputs()) {
      expect(isEncryptedSettingsFile(text)).toBe(true);
      expect(text).not.toContain("fake-sonarr-secret");
      const b = parseSettingsBundle(await decryptSettingsJson(text, "test passphrase"));
      expect(b.services.find((s) => s.id === "sonarr")?.apiKey).toBe("fake-sonarr-secret");
    }
  });

  it("writes nothing for a short passphrase", () => {
    const r = run(["--passphrase-stdin"], "short\n");
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(tmp, "out", "settings.json"))).toBe(false);
    expect(fs.existsSync(path.join(tmp, "apks"))).toBe(false);
  });
});
