import { describe, expect, it } from "vitest";
import {
  isLanHubUrl,
  isWanHubUrl,
  planPhotoDumpSetupApply,
  preferHubRemoteUrl,
} from "./photoDumpSetupApply";

describe("photoDumpSetupApply", () => {
  it("classifies LAN vs WAN hosts", () => {
    expect(isLanHubUrl("http://192.168.1.50:3000")).toBe(true);
    expect(isWanHubUrl("http://192.168.1.50:3000")).toBe(false);
    expect(isWanHubUrl("http://203.0.113.10:3000")).toBe(true);
    expect(isLanHubUrl("http://203.0.113.10:3000")).toBe(false);
    expect(isWanHubUrl("https://hub.example.com")).toBe(true);
  });

  it("LAN QR updates homeBaseUrl and does not overwrite WAN hub", () => {
    const plan = planPhotoDumpSetupApply({
      scannedUrl: "http://192.168.1.50:3000",
      existingWolHubUrl: "http://203.0.113.10",
      existingPhotoDumpUrl: "http://203.0.113.10",
    });
    expect(plan.homeBaseUrl).toBe("http://192.168.1.50");
    expect(plan.wolHubUrl).toBeUndefined();
    expect(plan.wolHubPort).toBe(3000);
    expect(plan.photoDumpUrl).toBeUndefined();
  });

  it("LAN QR clears private photo-dump url so wol.hubUrl is used", () => {
    const plan = planPhotoDumpSetupApply({
      scannedUrl: "http://10.0.0.8:3000",
      existingWolHubUrl: "http://203.0.113.10",
      existingPhotoDumpUrl: "http://192.168.1.50",
    });
    expect(plan.homeBaseUrl).toBe("http://10.0.0.8");
    expect(plan.wolHubUrl).toBeUndefined();
    expect(plan.photoDumpUrl).toBe("");
  });

  it("LAN QR never writes LAN into empty wol.hubUrl but sets photo-dump for LAN-only", () => {
    const plan = planPhotoDumpSetupApply({
      scannedUrl: "http://192.168.1.50:3000",
      existingWolHubUrl: "",
      existingPhotoDumpUrl: "",
    });
    expect(plan.homeBaseUrl).toBe("http://192.168.1.50");
    expect(plan.wolHubUrl).toBeUndefined();
    expect(plan.photoDumpUrl).toBe("http://192.168.1.50");
  });

  it("WAN QR sets wol.hubUrl and photo-dump url", () => {
    const plan = planPhotoDumpSetupApply({
      scannedUrl: "http://203.0.113.10:3000",
      existingWolHubUrl: "http://192.168.1.50",
      existingPhotoDumpUrl: "http://192.168.1.50",
    });
    expect(plan.homeBaseUrl).toBeUndefined();
    expect(plan.wolHubUrl).toBe("http://203.0.113.10");
    expect(plan.wolHubPort).toBe(3000);
    expect(plan.photoDumpUrl).toBe("http://203.0.113.10");
  });

  it("preferHubRemoteUrl recovers from LAN service.url when wol is WAN", () => {
    expect(
      preferHubRemoteUrl("http://192.168.1.50", "http://203.0.113.10"),
    ).toBe("http://203.0.113.10");
    expect(preferHubRemoteUrl("", "http://203.0.113.10")).toBe(
      "http://203.0.113.10",
    );
    expect(
      preferHubRemoteUrl("http://203.0.113.10", "http://192.168.1.50"),
    ).toBe("http://203.0.113.10");
  });
});

describe("isWanHubUrl local / VPN hosts", () => {
  it("does not treat localhost, Tailscale or .local hosts as public", () => {
    for (const u of [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://100.101.102.103:3000",
      "http://plexpc.tailnet-1234.ts.net:3000",
      "http://plexpc.local:3000",
      "http://plexpc",
      "http://10.0.0.5:3000",
      "http://[::1]:3000",
    ]) {
      expect(isWanHubUrl(u), u).toBe(false);
    }
    expect(isWanHubUrl("http://203.0.113.10:3000")).toBe(true);
    expect(isWanHubUrl("https://hub.example.com")).toBe(true);
    expect(isWanHubUrl("http://100.63.0.1")).toBe(true);
  });

  it("LAN QR keeps an existing Tailscale remote Hub address", () => {
    const plan = planPhotoDumpSetupApply({
      scannedUrl: "http://192.168.1.50:3000",
      existingWolHubUrl: "http://plexpc.tailnet-1234.ts.net",
      existingPhotoDumpUrl: "http://192.168.1.50",
    });
    expect(plan.wolHubUrl).toBeUndefined();
    expect(plan.photoDumpUrl).toBe("");
    expect(
      preferHubRemoteUrl("http://192.168.1.50", "http://100.101.102.103"),
    ).toBe("http://100.101.102.103");
  });
});
