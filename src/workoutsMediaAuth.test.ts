import { beforeEach, describe, expect, it } from "vitest";
import { setHubApiTokenCache } from "./hubAuth";
import {
  playlistForVlc,
  withHubAuthQuery,
  withVlcDirectStreamUrl,
} from "./workoutsApi";

describe("workout media auth URLs", () => {
  beforeEach(() => {
    setHubApiTokenCache("");
  });

  it("leaves URLs unchanged when no Hub token is set", () => {
    const url = "http://192.168.1.20:3000/api/workouts/media/42";
    expect(withHubAuthQuery(url)).toBe(url);
    expect(withVlcDirectStreamUrl(url)).toContain("mode=direct");
    expect(withVlcDirectStreamUrl(url)).not.toContain("hubToken=");
  });

  it("appends hubToken for Hub API media URLs", () => {
    setHubApiTokenCache("secret-token");
    const url = "http://192.168.1.20:3000/api/workouts/media/42";
    const withAuth = withHubAuthQuery(url);
    expect(withAuth).toContain("hubToken=secret-token");
    const vlc = withVlcDirectStreamUrl(url);
    expect(vlc).toContain("mode=direct");
    expect(vlc).toContain("player=vlc");
    expect(vlc).toContain("hubToken=secret-token");
  });

  it("playlistForVlc stamps every item", () => {
    setHubApiTokenCache("tok");
    const items = playlistForVlc([
      {
        title: "Warm",
        ratingKey: "1",
        url: "http://192.168.1.20:3000/api/workouts/media/1",
      },
      {
        title: "Day",
        ratingKey: "2",
        url: "http://192.168.1.20:3000/api/workouts/media/2",
      },
    ]);
    expect(items.every((i) => i.url.includes("hubToken=tok"))).toBe(true);
  });

  it("does not add the Hub token when the stream URL is already signed", () => {
    setHubApiTokenCache("secret-token");
    const url =
      "http://192.168.1.20:3000/api/workouts/media/42?exp=1999999999999&sig=" +
      "ab".repeat(32);
    expect(withHubAuthQuery(url)).not.toContain("hubToken=");
    expect(withHubAuthQuery(url)).toContain("sig=");
    const vlc = withVlcDirectStreamUrl(`${url}&hubToken=secret-token`);
    expect(vlc).not.toContain("hubToken=");
    expect(vlc).toContain("mode=direct");
    expect(vlc).toContain("sig=");
  });
});

describe("resolvePlaylistUrl keeps signed query", () => {
  it("preserves exp and sig when rewriting a localhost hub media URL", async () => {
    const { resolvePlaylistUrl } = await import("./workoutsApi");
    const sig = "cd".repeat(32);
    const out = resolvePlaylistUrl("http://192.168.1.20:3000", {
      ratingKey: "42",
      url: `http://localhost:3000/api/workouts/media/42?exp=1999999999999&sig=${sig}`,
    });
    expect(out).toBe(
      `http://192.168.1.20:3000/api/workouts/media/42?exp=1999999999999&sig=${sig}`,
    );
  });
});
