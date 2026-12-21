// The colibri engine: the official prebuilt release, downloaded, verified and unpacked unmodified.
// colibri is Apache-2.0, Copyright 2026 Vincenzo Fornaro (https://github.com/JustVugg/colibri).
const fs = require("node:fs");
const path = require("node:path");
const { downloadVerified, getJson, extract, compareVersions } = require("./net.cjs");

/** The release myLai ships with. SHA-256 values are the ones published with the release. */
const PINNED = {
  version: "2.4.0",
  base: "https://github.com/JustVugg/colibri/releases/download/v2.4.0/",
  assets: {
    "win32-x64": { name: "colibri-v2.4.0-windows-x86_64.zip", sha256: "7ca472458bb8770c10f3cc6aebda528a9af97e92fc5dcce2c547a831612a5bd0" },
    "win32-x64-cuda": { name: "colibri-v2.4.0-windows-x86_64-cuda.zip", sha256: "1bb0f3ace32143b065bd07184d8a32d958c401c075325916d49ba791053454b3" },
    "linux-x64": { name: "colibri-v2.4.0-linux-x86_64.tar.gz", sha256: "0391c357e8100bdc45c31dfa90aca9968a8012fd359171c6fd174b49ce105a76" },
    "linux-arm64": { name: "colibri-v2.4.0-linux-aarch64.tar.gz", sha256: "42c12f1617d7b97e688c2f04a562769508c0fdaf6c65eca34103ecc6df84c3c8" },
    "darwin-arm64": { name: "colibri-v2.4.0-macos-arm64.tar.gz", sha256: "987a337afdf6de744b5d47ca641457ae0431c8347b12bd51aed3fc9a9f0369ef" },
  },
};

const ASSET_SUFFIX = {
  "win32-x64": "windows-x86_64.zip",
  "win32-x64-cuda": "windows-x86_64-cuda.zip",
  "linux-x64": "linux-x86_64.tar.gz",
  "linux-arm64": "linux-aarch64.tar.gz",
  "darwin-arm64": "macos-arm64.tar.gz",
};

const platformKey = (platform = process.platform, arch = process.arch) => `${platform}-${arch}`;
const manifestPath = (dir) => path.join(dir, "mylai-engine.json");

function status(dir, key = platformKey()) {
  const supported = Boolean(PINNED.assets[key]);
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath(dir), "utf8"));
  } catch {
    manifest = null;
  }
  const installed = Boolean(manifest) && fs.existsSync(path.join(dir, "coli"));
  return {
    supported,
    platform: key,
    installed,
    version: installed ? manifest.version : null,
    cuda: installed ? Boolean(manifest.cuda) : false,
    pinnedVersion: PINNED.version,
    dir,
  };
}

/** Download, verify and unpack one release into `dir`. `release` defaults to the pinned one. */
async function install({ dir, noticesDir, key = platformKey(), cuda = false, release = null, onProgress, signal }) {
  const source = release || { version: PINNED.version, assets: Object.fromEntries(Object.entries(PINNED.assets).map(([k, a]) => [k, { url: PINNED.base + a.name, sha256: a.sha256, name: a.name }])) };
  const wanted = [key].concat(cuda && key === "win32-x64" ? ["win32-x64-cuda"] : []);
  for (const k of wanted) if (!source.assets[k]) throw new Error("No colibri build for this system (" + k + ")");
  const staging = dir + ".new";
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  try {
    for (const k of wanted) {
      const asset = source.assets[k];
      const archive = path.join(staging, asset.name);
      await downloadVerified({ url: asset.url, dest: archive, sha256: asset.sha256, signal, onProgress: (p) => onProgress && onProgress({ phase: "download", file: asset.name, ...p }) });
      if (onProgress) onProgress({ phase: "unpack", file: asset.name });
      await extract(archive, staging);
      fs.rmSync(archive, { force: true });
    }
    if (!fs.existsSync(path.join(staging, "coli"))) throw new Error("The archive does not contain the colibri launcher");
    // The release archives carry only LICENSE: keep NOTICE and the third-party notices beside it.
    for (const file of ["NOTICE", "THIRD_PARTY_NOTICES.md", "MODIFICATIONS.md"]) {
      const from = path.join(noticesDir, file);
      if (fs.existsSync(from)) fs.writeFileSync(path.join(staging, file === "MODIFICATIONS.md" ? "MYLAI_MODIFICATIONS.md" : file), fs.readFileSync(from));
    }
    fs.writeFileSync(manifestPath(staging), JSON.stringify({ version: source.version, platform: key, cuda: wanted.length > 1, installedAt: new Date().toISOString(), source: "https://github.com/JustVugg/colibri/releases/tag/v" + source.version }, null, 2));
    const old = dir + ".old";
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(dir)) fs.renameSync(dir, old);
    fs.renameSync(staging, dir);
    fs.rmSync(old, { recursive: true, force: true });
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  return status(dir, key);
}

/** The newest colibri release on GitHub, with the SHA-256 GitHub publishes for each file. */
async function latestRelease(repo) {
  const data = await getJson(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`);
  const version = String(data.tag_name || "").replace(/^v/, "");
  const assets = {};
  for (const [key, suffix] of Object.entries(ASSET_SUFFIX)) {
    const found = (data.assets || []).find((a) => a.name === `colibri-v${version}-${suffix}`);
    const sha256 = found && /^sha256:[0-9a-f]{64}$/.test(found.digest || "") ? found.digest.slice(7) : null;
    if (found && sha256) assets[key] = { name: found.name, url: found.browser_download_url, sha256 };
  }
  return { version, assets, url: data.html_url, notes: String(data.body || "").slice(0, 4000) };
}

async function checkUpdate(dir, repo, key = platformKey()) {
  const current = status(dir, key);
  const latest = await latestRelease(repo);
  const available = Boolean(current.version) && compareVersions(latest.version, current.version) > 0 && Boolean(latest.assets[key]);
  return { current: current.version, latest: latest.version, available, url: latest.url, release: latest };
}

module.exports = { PINNED, platformKey, status, install, latestRelease, checkUpdate };
