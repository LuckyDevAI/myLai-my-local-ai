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
const agents = require("./lib/agents.cjs");
const { McpManager } = require("./lib/mcp.cjs");
const { ChatVault } = require("./lib/chat-vault.cjs");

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
let settings, vault, keyVault, runtime, updates, voice, mcp, chats;
// Language of the confirmations myLai itself shows: Italian when the interface is in Italian, English otherwise.
let uiLang = "en";
const T = (it, en) => (uiLang === "it" ? it : en);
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


// ---------------------------------------------------------------- confirmations (never answered by the interface)
const ask = async ({ message, detail, yes, no, signal }) => {
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, { type: "warning", title: "myLai", message, detail, buttons: [no, yes], defaultId: 0, cancelId: 0, noLink: true, normalizeAccessKeys: false, ...(signal ? { signal } : {}) });
  return response === 1;
};
const list = (items) => (items.length ? items.map((item, i) => `${i + 1}. ${item}`).join("\n") : T("(nessuno)", "(none)"));

/** The only way an MCP process starts or an MCP tool runs. */
function confirmMcp(request, signal) {
  if (request.kind === "start")
    return ask({
      signal,
      message: T(`Avviare il programma del server MCP «${request.name}»?`, `Start the program of the MCP server "${request.name}"?`),
      detail: [
        T("Programma:", "Program:") + "\n" + request.file,
        T("Argomenti:", "Arguments:") + "\n" + list(request.args),
        T("Cartella di lavoro:", "Working folder:") + " " + (request.cwd || T("(predefinita)", "(default)")),
        T("Variabili d'ambiente (i valori restano nascosti):", "Environment variables (values stay hidden):") + " " + (request.envNames.join(", ") || T("(nessuna)", "(none)")),
        T("Il programma viene eseguito su questo computer con i tuoi permessi, senza passare da una shell. Avvialo solo se ti fidi di chi lo ha scritto.", "The program runs on this computer with your permissions, without going through a shell. Start it only if you trust who wrote it."),
      ].join("\n\n"),
      yes: T("Avvia", "Start"), no: T("Non avviare", "Do not start"),
    });
  return ask({
    signal,
    message: T(`Il modello chiede di usare lo strumento «${request.tool}» del server «${request.server}».`, `The model asks to use the tool "${request.tool}" of the server "${request.server}".`),
    detail: [
      ...(request.description ? [T("Descrizione data dal server:", "Description given by the server:") + "\n" + request.description.slice(0, 400)] : []),
      T("Parametri:", "Parameters:") + "\n" + request.args,
      T("Consenti solo se è ciò che hai chiesto tu. Il testo di un documento allegato o il risultato di un altro strumento possono aver suggerito questa richiesta al modello: non valgono come autorizzazione.", "Allow it only if it is what you asked for. The text of an attached document or the result of another tool may have suggested this request to the model: they do not count as permission."),
    ].join("\n\n"),
    yes: T("Consenti questa volta", "Allow this once"), no: T("Non consentire", "Do not allow"),
  });
}

const chooseFolder = async (title) => {
  const result = await dialog.showOpenDialog(win, { title, properties: ["openDirectory"] });
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
};
const readyEngine = async (input, needAnthropic) => {
  const found = await agents.probeEngine(input && input.base);
  if (!found.local) throw new Error("agent-not-local");
  if (!found.ok) throw new Error("agent-engine-off");
  if (needAnthropic && !found.anthropic) throw new Error("agent-no-anthropic");
  return found;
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
  "app.setLanguage": (lang) => {
    uiLang = lang === "it" ? "it" : "en";
  },
  // ---- coding agents. The interface names only the engine address: programs and files are fixed here.
  "agents.status": async (input) => {
    const found = await agents.probeEngine(input && input.base);
    const cline = agents.clineStatus({ base: input && input.base });
    return { engine: { ok: found.ok, local: found.local, model: found.model, anthropic: found.anthropic }, claude: agents.claudeStatus(), cline: { ...cline, restore: agents.clineRestoreInfo(cline.file) }, terminal: Boolean(agents.findTerminal()) };
  },
  "agents.launchClaude": async (input) => {
    const found = await readyEngine(input, true);
    const status = agents.claudeStatus();
    if (!status.installed) throw new Error("agent-not-installed");
    if (status.block) throw new Error(status.block);
    const cwd = await chooseFolder(T("Cartella del progetto da aprire con Claude Code", "Project folder to open with Claude Code"));
    if (!cwd) return { launched: false };
    // Now that the folder is known: its own settings files, the repository's and the system's. Any of them that
    // sets an address, a credential, a provider or headers, or cannot be read, stops the start.
    const block = agents.claudeBlock(agents.claudeConflicts({ cwd }));
    if (block) throw new Error(block);
    // Variables for that window only: nothing is written to Claude Code's settings.
    await agents.openTerminal(agents.terminalPlan({ program: process.platform === "win32" ? "claude" : status.path, vars: agents.claudeEnv(found.root, found.model), unset: agents.CLAUDE_UNSET, cwd, scriptDir: path.join(app.getPath("userData"), "agents") }));
    return { launched: true, dir: cwd, model: found.model };
  },
  "agents.connectCline": async (input) => {
    const found = await readyEngine(input, false);
    const plan = agents.clinePlan({ file: agents.clineFile(), v1: found.v1, model: found.model });
    const was = (value) => value || T("(non impostato)", "(not set)");
    const ok = await ask({
      message: T("Modificare la configurazione di Cline per usare il motore locale?", "Change Cline's configuration to use the local engine?"),
      detail: [
        T("File:", "File:") + "\n" + plan.file + (plan.exists ? "" : "\n" + T("(non esiste: verrà creato)", "(it does not exist: it will be created)")),
        T("Cosa cambia:", "What changes:") + "\n" + [
          T("Provider in uso", "Provider in use") + `: ${was(plan.before.lastUsedProvider)} → ${plan.after.lastUsedProvider}`,
          T("Indirizzo", "Address") + ` (openai-compatible): ${was(plan.before.baseUrl)} → ${plan.after.baseUrl}`,
          T("Modello", "Model") + ` (openai-compatible): ${was(plan.before.model)} → ${plan.after.model}`,
          T("Chiave", "Key") + " (openai-compatible): " + (plan.replacesKey ? T("quella salvata viene sostituita da", "the saved one is replaced by") : T("viene impostata a", "is set to")) + ` "${agents.LOCAL_KEY}" ` + T("(il motore locale non usa chiavi)", "(the local engine uses no key)"),
        ].join("\n"),
        T("Le altre voci del file non vengono toccate.", "The other entries of the file are not touched."),
        plan.exists ? T("Prima della modifica il file attuale viene copiato accanto, con estensione .mylai-backup: «Ripristina» lo rimette com'era.", "Before the change the current file is copied beside it, with the extension .mylai-backup: \"Restore\" puts it back as it was.") : T("«Ripristina» elimina il file creato.", "\"Restore\" deletes the created file."),
      ].join("\n\n"),
      yes: T("Modifica il file", "Change the file"), no: T("Annulla", "Cancel"),
    });
    if (!ok) return { changed: false };
    agents.clineApply(plan);
    return { changed: true, model: found.model };
  },
  "agents.restoreCline": async () => {
    const file = agents.clineFile();
    const info = agents.clineRestoreInfo(file);
    if (!info) throw new Error("cline-no-backup");
    const ok = await ask({
      message: T("Ripristinare la configurazione di Cline com'era prima di myLai?", "Restore Cline's configuration as it was before myLai?"),
      detail: [
        T("File:", "File:") + "\n" + file,
        info.existed ? T("Il file torna alla copia salvata", "The file goes back to the copy saved") + (info.savedAt ? " (" + new Date(info.savedAt).toLocaleString(uiLang) + ")" : "") + "." : T("Prima non esisteva: il file viene eliminato.", "It did not exist before: the file is deleted."),
        T("Le modifiche fatte a questo file dopo il collegamento vanno perse.", "Changes made to this file after connecting are lost."),
      ].join("\n\n"),
      yes: T("Ripristina", "Restore"), no: T("Annulla", "Cancel"),
    });
    if (!ok) return { restored: false };
    agents.clineRestore(file);
    return { restored: true };
  },
  "agents.launchCline": async (input) => {
    await readyEngine(input, false);
    const status = agents.clineStatus({ base: input && input.base });
    if (!status.installed) throw new Error("agent-not-installed");
    if (!status.connected) throw new Error("agent-not-connected");
    const cwd = await chooseFolder(T("Cartella del progetto da aprire con Cline", "Project folder to open with Cline"));
    if (!cwd) return { launched: false };
    await agents.openTerminal(agents.terminalPlan({ program: process.platform === "win32" ? "cline" : agents.clineCommand(), vars: {}, cwd, scriptDir: path.join(app.getPath("userData"), "agents") }));
    return { launched: true, dir: cwd };
  },
  // ---- MCP servers. Starting a program and running a tool are confirmed in confirmMcp, never by the interface.
  "mcp.list": () => mcp.list(),
  "mcp.save": (definition) => mcp.save(definition),
  "mcp.remove": (id) => mcp.remove(String(id)),
  "mcp.start": (id) => mcp.start(String(id)),
  "mcp.stop": (id) => mcp.stop(String(id)),
  "mcp.call": (request) => mcp.call(String(request && request.id), String(request && request.tool), request && request.args),
  "mcp.cancelPending": () => mcp.cancelPending(),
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
  // ---- saved conversations: encrypted here, with a key the interface never receives.
  "chats.status": () => chats.status(),
  "chats.list": () => chats.list(),
  "chats.put": (conversation) => chats.put(conversation),
  "chats.remove": (ids) => chats.remove(ids),
  // After the move to encrypted files: erase what the interface's own database kept in clear text.
  "chats.purgeLegacy": async () => {
    await win.webContents.session.clearStorageData({ origin: ORIGIN, storages: ["indexdb"] });
    return true;
  },
  "chats.removeUnreadable": async () => {
    const allowed = await ask({
      message: T("Eliminare le chat che non si possono più leggere?", "Delete the chats that can no longer be read?"),
      detail: T("Sono cifrate con una chiave che non è più disponibile, oppure sono danneggiate. Una volta eliminate non si potranno recuperare, nemmeno se la chiave tornasse disponibile.", "They are encrypted with a key that is no longer available, or they are damaged. Once deleted they cannot be recovered, not even if the key became available again."),
      yes: T("Elimina", "Delete"), no: T("Annulla", "Cancel"),
    });
    return allowed ? chats.removeUnreadable() : -1;
  },
  "chats.resetKey": async () => {
    const allowed = await ask({
      message: T("Usare una nuova chiave per le chat?", "Use a new key for the chats?"),
      detail: T("La chiave attuale non si può leggere dal portachiavi di sistema. Con una nuova chiave potrai salvare di nuovo le chat, ma quelle già salvate resteranno illeggibili finché la vecchia chiave non torna disponibile. I file delle vecchie chat e della vecchia chiave non vengono eliminati.", "The current key cannot be read from the system keychain. With a new key you can save chats again, but the ones already saved stay unreadable until the old key is available again. The files of the old chats and of the old key are not deleted."),
      yes: T("Usa una nuova chiave", "Use a new key"), no: T("Annulla", "Cancel"),
    });
    return allowed ? chats.resetKey() : chats.status();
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
app.on("before-quit", () => { runtime?.dispose(); voice?.cancel(); mcp?.dispose(); });
process.on("exit", () => mcp?.dispose());
app.on("window-all-closed", () => app.quit());
app.whenReady().then(() => {
  settings = new Settings(app.getPath("userData"));
  vault = new TokenVault(app.getPath("userData"), safeStorage);
  keyVault = new TokenVault(app.getPath("userData"), safeStorage, "trainer-key.bin");
  chats = new ChatVault({ dir: app.getPath("userData"), safeStorage });
  mcp = new McpManager({ dir: app.getPath("userData"), vault: new TokenVault(app.getPath("userData"), safeStorage, "mcp-secrets.bin"), confirm: confirmMcp, onEvent: send });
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
