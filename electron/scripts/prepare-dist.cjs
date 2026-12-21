// Copy the built interface next to main.cjs as electron/dist/{client,server}.
// `bun run build` in the project root writes it to dist/ inside Lovable and to .output/ everywhere
// else (GitHub Actions, a contributor's machine); nitro.json names the folders in both cases.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const to = path.join(__dirname, "..", "dist");

function readBuild(dir) {
  const manifest = path.join(root, dir, "nitro.json");
  if (!fs.existsSync(manifest)) return null;
  const info = JSON.parse(fs.readFileSync(manifest, "utf8"));
  const server = path.join(root, dir, path.dirname(info.serverEntry ?? "server/index.mjs"));
  const client = path.join(root, dir, info.publicDir ?? "public");
  if (!fs.existsSync(path.join(server, "index.mjs")) || !fs.existsSync(client)) return null;
  return { dir, server, client, builtAt: fs.statSync(manifest).mtimeMs };
}

// With both folders present, the most recent build wins.
const build = [".output", "dist"].map(readBuild).filter(Boolean).sort((a, b) => b.builtAt - a.builtAt)[0];
if (!build) {
  console.error("Build the interface first: run `bun run build` (or `npm run build`) in the project root.");
  console.error("Looked for nitro.json with its server and client folders in .output/ and dist/.");
  process.exit(1);
}

fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(build.server, path.join(to, "server"), { recursive: true });
fs.cpSync(build.client, path.join(to, "client"), { recursive: true });
console.log(`Interface copied from ${build.dir}/ to electron/dist`);
