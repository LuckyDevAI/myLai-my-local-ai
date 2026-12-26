// myLai desktop: serves the built interface from inside the app and exposes the engine to it.
const { app, BrowserWindow, dialog, ipcMain, net, safeStorage, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { Readable, pipeline } = require("node:stream");
const { pathToFileURL } = require("node:url");

const config = require("./app-config.json");
const engine = require("./lib/engine.cjs");
const python = require("./lib/python.cjs");
const { probeHardware, installedModels, EngineRuntime } = require("./lib/runtime.cjs");
const { Settings, TokenVault } = require("./lib/store.cjs");
const { trainerRequest } = require("./lib/trainer.cjs");
const { AppUpdates } = require("./lib/updates.cjs");
const { LocalVoice } = require("./lib/voice.cjs");

// ---------------------------------------------------------------- the interface, served locally
const PORT = 20000 + ([...app.getName()].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 12000);
const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;
const DIST = path.join(__dirname, "dist");
const SERVER = ["index.mjs", "index.js"].map((f) => path.join(DIST, "server", f)).find((f) => fs.existsSync(f));
const CLIENT = SERVER ? path.join(DIST, "client") : DIST;
// Python cannot read inside the app archive: the probe script is copied to the user's data folder.
function probeScript() {
  const to = path.join(app.getPath("userData"), "probe", "mylai_probe.py");
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, fs.readFileSync(path.join(__dirname, "py", "mylai_probe.py")));
  return to;
}

async function fileResponse(file, range) {
  const { size } = fs.statSync(file);
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
  const start = from ? Number(from) : Math.max(size - Number(to || size), 0);
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  const partial = Boolean(from || to) && start <= end;
  const response = await net.fetch(pathToFileURL(file).href, partial ? { headers: { range: `bytes=${start}-${end}` } } : undefined);
  const type = response.headers.get("content-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "accept-ranges": "bytes", "content-length": String(partial ? end - start + 1 : size) };
  if (partial) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  return new Response(response.body, { status: partial ? 206 : 200, headers });
}

let appServer;
async function respond(req) {
  const url = new URL(req.url, ORIGIN);
  const file = path.join(CLIENT, decodeURIComponent(url.pathname));
  if (file.startsWith(CLIENT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return fileResponse(file, req.headers.range);
  if (!SERVER) return fileResponse(path.join(CLIENT, "index.html"));
  appServer ??= (await import(pathToFileURL(SERVER).href)).default;
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) headers.set(name, String(value));
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const response = await appServer.fetch(new Request(url, { method: req.method, headers, body }), {}, { waitUntil() {}, passThroughOnException() {} });
  const responseHeaders = new Headers(response.headers);
  for (const name of ["content-encoding", "content-length", "transfer-encoding"]) responseHeaders.delete(name);
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

const server = http.createServer(async (req, res) => {
  const site = req.headers["sec-fetch-site"];
  const navigation = req.method === "GET" && req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document";
  if (req.headers.host !== HOST || (site && site !== "same-origin" && site !== "none" && !navigation)) return res.writeHead(403).end();
  try {
    const response = await respond(req);
    const headers = Object.fromEntries(response.headers);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers["set-cookie"] = cookies;
    res.writeHead(response.status, headers);
    if (response.body) pipeline(Readable.fromWeb(response.body), res, () => {});
    else res.end();
  } catch (error) {
    console.error(error);
    res.writeHead(500).end(String(error));
  }
});

// ---------------------------------------------------------------- state
let win = null;
let settings, vault, keyVault, runtime, updates, voice;
const dirs = () => {
  const data = app.getPath("userData");
  return {
    data,
    engine: path.join(data, "engine"),
    python: path.join(data, "python-private"),
    setupHome: path.join(data, "colibri-setup"),
    models: settings.get().modelsDir || path.join(app.getPath("home"), "myLai-models"),
    hardware: path.join(data, "hardware.json"),
  };
};
const send = (payload) => {
  if (win && !win.isDestroyed()) win.webContents.send("mylai:event", payload);
};
const noticesDir = () => path.join(__dirname, "third_party", "colibri");
const requirePython = async () => {
  const found = await python.detect(dirs().python);
  if (!found) throw new Error("python-missing");
  return found;
};
const requireEngine = () => {
  if (!engine.status(dirs().engine).installed) throw new Error("engine-missing");
};

// ---------------------------------------------------------------- calls from the interface
const handlers = {
  "app.info": () => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    locale: app.getLocale(),
    packaged: app.isPackaged,
    autostartSupported: process.platform !== "linux",
    autostart: process.platform !== "linux" ? app.getLoginItemSettings().openAtLogin : false,
    appRepo: config.appRepo,
  }),
  "app.setAutostart": (on) => {
    if (process.platform === "linux") return false;
    app.setLoginItemSettings({ openAtLogin: Boolean(on) });
    return app.getLoginItemSettings().openAtLogin;
  },
  "app.openExternal": (url) => {
    if (typeof url === "string" && /^https:\/\//.test(url)) shell.openExternal(url);
  },
  "app.licenses": () => {
    const read = (file) => {
      try {
        return fs.readFileSync(file, "utf8");
      } catch {
        return "";
      }
    };
    const res = app.isPackaged ? process.resourcesPath : path.join(__dirname, "..");
    return {
      mylai: { license: read(path.join(res, "LICENSE")), notice: read(path.join(res, "NOTICE")) },
      colibri: { license: read(path.join(noticesDir(), "LICENSE")), notice: read(path.join(noticesDir(), "NOTICE")), thirdParty: read(path.join(noticesDir(), "THIRD_PARTY_NOTICES.md")), modifications: read(path.join(noticesDir(), "MODIFICATIONS.md")) },
    };
  },
  "win.minimize": () => win.minimize(),
  "win.toggleMaximize": () => {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  },
  "win.close": () => win.close(),
  "win.isMaximized": () => win.isMaximized(),
  "settings.get": () => ({ ...settings.get(), modelsDir: dirs().models }),
  "settings.set": (patch) => settings.set(patch || {}),
  "settings.chooseModelsDir": async () => {
    const result = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    settings.set({ modelsDir: result.filePaths[0] });
    runtime.modelsDir = result.filePaths[0];
    return result.filePaths[0];
  },
  "python.detect": () => python.detect(dirs().python),
  "python.install": () => python.installPrivate({ privateDir: dirs().python, onProgress: (p) => send({ scope: "python", ...p }) }),
  "engine.status": () => engine.status(dirs().engine),
  "engine.install": (options) => engine.install({ dir: dirs().engine, noticesDir: noticesDir(), cuda: Boolean(options && options.cuda), onProgress: (p) => send({ scope: "engine-install", ...p }) }),
  "engine.checkUpdate": async () => {
    const result = await engine.checkUpdate(dirs().engine, config.engineRepo);
    return { current: result.current, latest: result.latest, available: result.available, url: result.url };
  },
  "engine.update": async () => {
    const result = await engine.checkUpdate(dirs().engine, config.engineRepo);
    if (!result.available) return engine.status(dirs().engine);
    await runtime.stop();
    const cuda = engine.status(dirs().engine).cuda;
    return engine.install({ dir: dirs().engine, noticesDir: noticesDir(), cuda, release: result.release, onProgress: (p) => send({ scope: "engine-install", ...p }) });
  },
  "hardware.cached": () => {
    try {
      return JSON.parse(fs.readFileSync(dirs().hardware, "utf8"));
    } catch {
      return null;
    }
  },
  "hardware.probe": async (options) => {
    requireEngine();
    const py = await requirePython();
    const d = dirs();
    const report = await probeHardware({ python: py, engineDir: d.engine, probeScript: probeScript(), modelsDir: d.models, quick: Boolean(options && options.quick), setupHome: d.setupHome });
    fs.writeFileSync(d.hardware, JSON.stringify(report));
    return report;
  },
  "models.installed": () => installedModels(dirs().models),
  "models.install": async (modelId) => {
    requireEngine();
    return runtime.installModel(await requirePython(), String(modelId));
  },
  "models.cancelInstall": () => runtime.cancelInstall(),
  "serve.status": () => runtime.status(),
  "serve.start": async (options) => {
    requireEngine();
    const found = installedModels(dirs().models).find((m) => m.id === (options && options.modelId));
    if (!found) throw new Error("model-missing");
    return runtime.start(await requirePython(), found.dir, { ctx: Number(options.ctx) || 0 });
  },
  "serve.stop": () => runtime.stop(),
  "serve.logs": () => runtime.logs.slice(-200),
  "token.status": () => vault.status(),
  "token.set": (token) => vault.set(token),
  "token.clear": () => vault.clear(),
  "trainerKey.status": () => keyVault.status(),
  "trainerKey.set": (key) => keyVault.set(key),
  "trainerKey.clear": () => keyVault.clear(),
  // The interface never supplies secrets: the key and the token come only from the vaults.
  "trainer.request": async (request) => {
    const { base, method, path: route, body } = request || {};
    return trainerRequest({ base, method, path: route, body, key: await keyVault.read(), token: request && request.withToken ? await vault.read() : null });
  },
  "updates.get": () => updates.get(),
  "updates.check": () => updates.check(),
  "updates.download": () => updates.download(),
  "updates.install": () => updates.install(),
  "voice.status": () => voice.status(),
  "voice.install": () => voice.install(),
  "voice.transcribe": (audio) => voice.transcribe(audio),
  "voice.cancel": () => voice.cancel(),
};

function registerHandlers() {
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle("mylai:" + name, async (event, ...args) => {
      // Only the interface served by this app may call the desktop.
      if (!String(event.senderFrame && event.senderFrame.url).startsWith(ORIGIN + "/")) throw new Error("forbidden");
      return handler(...args);
    });
  }
}

function createWindow() {
  const mac = process.platform === "darwin";
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0a1020",
    icon: path.join(__dirname, "build", "icon.png"),
    // myLai draws its own header: logo, name, gear menu and (Windows, Linux) the window buttons.
    frame: mac,
    titleBarStyle: mac ? "hiddenInset" : "default",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.cjs") },
  });
  win.on("maximize", () => send({ scope: "window", maximized: true }));
  win.on("unmaximize", () => send({ scope: "window", maximized: false }));
  // Only our own top-level interface can request audio. No camera or external frames.
  const session = win.webContents.session;
  session.setPermissionCheckHandler((contents, permission, origin, details) =>
    contents === win?.webContents && permission === "media" && origin === ORIGIN &&
    details.mediaType === "audio" && details.isMainFrame);
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (contents !== win?.webContents || permission !== "media" || !details.isMainFrame ||
        !details.requestingUrl.startsWith(ORIGIN + "/") ||
        !details.mediaTypes?.length || details.mediaTypes.some((type) => type !== "audio")) return callback(false);
    dialog.showMessageBox(win, { type: "question", title: "myLai — Microfono / Microphone",
      message: "Consenti il microfono per la dettatura locale? / Allow the microphone for local dictation?",
      detail: "L’audio viene elaborato sul computer, non inviato a servizi esterni. / Audio is processed on this computer, not sent to external services.",
      buttons: ["Non consentire / Deny", "Consenti / Allow"], defaultId: 0, cancelId: 0,
    }).then(({ response }) => callback(response === 1)).catch(() => callback(false));
  });
  win.on("closed", () => voice?.cancel());
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(ORIGIN + "/")) {
      event.preventDefault();
      if (/^https:/.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(ORIGIN + "/");
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
});

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  if (win?.isMinimized()) win.restore();
  win?.focus();
});
app.on("before-quit", () => { runtime?.dispose(); voice?.cancel(); });
app.on("window-all-closed", () => app.quit());
app.whenReady().then(() => {
  settings = new Settings(app.getPath("userData"));
  vault = new TokenVault(app.getPath("userData"), safeStorage);
  keyVault = new TokenVault(app.getPath("userData"), safeStorage, "trainer-key.bin");
  const voiceDir = path.join(app.getPath("userData"), "voice");
  fs.mkdirSync(voiceDir, { recursive: true });
  const voiceScript = path.join(voiceDir, "mylai_voice.py");
  fs.writeFileSync(voiceScript, fs.readFileSync(path.join(__dirname, "py", "mylai_voice.py")));
  voice = new LocalVoice({ dir: voiceDir, script: voiceScript, onEvent: send,
    getPython: async (signal) => (await python.detect(dirs().python)) || python.installPrivate({ privateDir: dirs().python, signal,
      onProgress: (p) => send({ scope: "voice", phase: "python", ...p }) }),
  });
  const d = dirs();
  runtime = new EngineRuntime({ engineDir: d.engine, modelsDir: d.models, setupHome: d.setupHome, port: config.enginePort, origin: ORIGIN, onEvent: send });
  updates = new AppUpdates({ app, repo: config.appRepo, getMode: () => settings.get().updateMode, onEvent: send, openExternal: (url) => shell.openExternal(url) });
  registerHandlers();
  server.once("error", (error) => {
    dialog.showErrorBox(app.getName(), `Could not start: port ${PORT} is in use (${error.code}).`);
    app.quit();
  });
  server.listen(PORT, "127.0.0.1", () => {
    createWindow();
    if (app.isPackaged) setTimeout(() => updates.check(), 8000);
  });
});
