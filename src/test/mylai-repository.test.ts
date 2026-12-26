import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_REPO, APP_VERSION } from "@/lib/mylai/app-config";

describe("myLai GitHub repository", () => {
  it("uses the owner's actual repository for the interface, desktop updates and releases", () => {
    const expected = { owner: "LuckyDevAI", repo: "myLai-my-local-ai" };
    const root = path.resolve(__dirname, "../..");
    const config = JSON.parse(readFileSync(path.join(root, "electron/app-config.json"), "utf8"));
    const desktop = JSON.parse(readFileSync(path.join(root, "electron/package.json"), "utf8"));
    expect(APP_REPO).toEqual(expected);
    expect(config.appRepo).toEqual(expected);
    expect(desktop.build.publish).toContainEqual({ provider: "github", ...expected });
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(`https://github.com/${expected.owner}/${expected.repo}/releases`);
    expect(readme).not.toContain("https://github.com/LuckydevAi/mylai/");
  });
  it("shows in the interface the same version the desktop app is built with", () => {
    const desktop = JSON.parse(readFileSync(path.resolve(__dirname, "../../electron/package.json"), "utf8"));
    expect(APP_VERSION).toBe(desktop.version);
  });
});