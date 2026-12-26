// The only bridge between the interface and the desktop: a fixed list of calls, no Node access.
const { contextBridge, ipcRenderer } = require("electron");

const call = (name) => (...args) => ipcRenderer.invoke("mylai:" + name, ...args);

contextBridge.exposeInMainWorld("mylai", {
  platform: process.platform,
  app: { setLanguage: call("app.setLanguage"), info: call("app.info"), setAutostart: call("app.setAutostart"), openExternal: call("app.openExternal"), licenses: call("app.licenses") },
  win: { minimize: call("win.minimize"), toggleMaximize: call("win.toggleMaximize"), close: call("win.close"), isMaximized: call("win.isMaximized") },
  settings: { get: call("settings.get"), set: call("settings.set"), chooseModelsDir: call("settings.chooseModelsDir") },
  python: { detect: call("python.detect"), install: call("python.install") },
  engine: { status: call("engine.status"), install: call("engine.install"), checkUpdate: call("engine.checkUpdate"), update: call("engine.update") },
  hardware: { cached: call("hardware.cached"), probe: call("hardware.probe") },
  models: { installed: call("models.installed"), install: call("models.install"), cancelInstall: call("models.cancelInstall") },
  serve: { status: call("serve.status"), start: call("serve.start"), stop: call("serve.stop"), logs: call("serve.logs") },
  token: { status: call("token.status"), set: call("token.set"), clear: call("token.clear") },
  trainerKey: { status: call("trainerKey.status"), set: call("trainerKey.set"), clear: call("trainerKey.clear") },
  trainer: { request: call("trainer.request") },
  voice: { status: call("voice.status"), install: call("voice.install"), transcribe: call("voice.transcribe"), cancel: call("voice.cancel") },
  agents: { status: call("agents.status"), launchClaude: call("agents.launchClaude"), connectCline: call("agents.connectCline"), restoreCline: call("agents.restoreCline"), launchCline: call("agents.launchCline") },
  mcp: { list: call("mcp.list"), save: call("mcp.save"), remove: call("mcp.remove"), start: call("mcp.start"), stop: call("mcp.stop"), call: call("mcp.call"), cancelPending: call("mcp.cancelPending") },
  chats: { status: call("chats.status"), list: call("chats.list"), put: call("chats.put"), remove: call("chats.remove"), purgeLegacy: call("chats.purgeLegacy"), removeUnreadable: call("chats.removeUnreadable"), resetKey: call("chats.resetKey") },
  updates: { get: call("updates.get"), check: call("updates.check"), download: call("updates.download"), install: call("updates.install") },
  onEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("mylai:event", handler);
    return () => ipcRenderer.removeListener("mylai:event", handler);
  },
});
