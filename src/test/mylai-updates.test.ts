import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { AppUpdates } = require("../../electron/lib/updates.cjs") as {
  AppUpdates: new (o: object) => { check(): Promise<{ status: string; latest: string | null; error: string | null }> };
};

const make = () =>
  new AppUpdates({
    app: { getVersion: () => "0.1.0", isPackaged: false },
    repo: { owner: "o", repo: "r" },
    getMode: () => "manual",
    onEvent: () => {},
    openExternal: () => {},
  });

describe("myLai update check", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports up to date, not a failure, while no release is published yet", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    const state = await make().check();
    expect(state.status).toBe("current");
    expect(state.error).toBeNull();
  });

  it("offers a newer published version", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ tag_name: "v0.2.0", html_url: "https://example.test/r" }));
    const state = await make().check();
    expect(state.status).toBe("available");
    expect(state.latest).toBe("0.2.0");
  });

  it("still reports a failure when the check cannot be made", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
    expect((await make().check()).status).toBe("error");
  });
});
