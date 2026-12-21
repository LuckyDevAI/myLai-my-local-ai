// Copy the built interface (../dist, from `bun run build` in the project root) next to main.cjs.
const fs = require("node:fs");
const path = require("node:path");
const from = path.join(__dirname, "..", "..", "dist");
const to = path.join(__dirname, "..", "dist");
if (!fs.existsSync(from)) {
  console.error("Build the interface first: run `bun run build` (or `npm run build`) in the project root.");
  process.exit(1);
}
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });
console.log("Interface copied to electron/dist");
