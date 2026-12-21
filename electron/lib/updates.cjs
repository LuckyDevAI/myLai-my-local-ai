// myLai's own updates (separate from the engine's). The user chooses automatic or manual in Settings.
const { getJson, compareVersions } = require("./net.cjs");

class AppUpdates {
  constructor({ app, repo, getMode, onEvent, openExternal }) {
    Object.assign(this, { app, repo, getMode, onEvent, openExternal });
    this.state = { status: "idle", current: app.getVersion(), latest: null, url: null, canInstall: false, error: null };
    this.updater = null;
    // Unsigned macOS builds cannot replace themselves: there the update is always a manual download.
    this.selfUpdate = app.isPackaged && process.platform !== "darwin" && !(process.platform === "linux" && !process.env.APPIMAGE);
    if (this.selfUpdate) {
      try {
        const { autoUpdater } = require("electron-updater");
        this.updater = autoUpdater;
        autoUpdater.autoDownload = false;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on("download-progress", (p) => this.emit({ status: "downloading", done: p.transferred, total: p.total }));
        autoUpdater.on("update-downloaded", () => this.emit({ status: "ready", canInstall: true }));
        autoUpdater.on("error", (error) => this.emit({ status: "error", error: String(error && error.message ? error.message : error).slice(0, 200) }));
      } catch {
        this.updater = null;
        this.selfUpdate = false;
      }
    }
  }
  emit(patch) {
    this.state = { ...this.state, ...patch };
    this.onEvent({ scope: "app-update", ...this.state });
  }
  get() {
    return { ...this.state, mode: this.getMode(), selfUpdate: this.selfUpdate };
  }
  async check() {
    this.emit({ status: "checking", error: null });
    try {
      const release = await getJson(`https://api.github.com/repos/${this.repo.owner}/${this.repo.repo}/releases/latest`);
      const latest = String(release.tag_name || "").replace(/^v/, "");
      const available = compareVersions(latest, this.state.current) > 0;
      this.emit({ status: available ? "available" : "current", latest, url: release.html_url });
      if (available && this.getMode() === "auto" && this.selfUpdate) await this.download();
    } catch (error) {
      // GitHub answers 404 while the repository has no published release: nothing newer exists, which is not a failure.
      if (String(error && error.message) === "HTTP 404") this.emit({ status: "current", latest: null, url: null });
      else this.emit({ status: "error", error: String(error.message || error).slice(0, 200) });
    }
    return this.get();
  }
  async download() {
    if (!this.selfUpdate || !this.updater) {
      if (this.state.url) this.openExternal(this.state.url);
      return this.get();
    }
    this.emit({ status: "downloading", done: 0, total: 0 });
    try {
      await this.updater.checkForUpdates();
      await this.updater.downloadUpdate();
    } catch (error) {
      this.emit({ status: "error", error: String(error.message || error).slice(0, 200) });
    }
    return this.get();
  }
  install() {
    if (this.updater && this.state.canInstall) this.updater.quitAndInstall();
  }
}

module.exports = { AppUpdates };
