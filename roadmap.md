# myLai roadmap

Open tasks (each waits on something outside this project):

- Create the public GitHub repository and push the code. The code assumes `apprentice-technology/mylai`: if the name differs, change it in `electron/app-config.json`, `electron/package.json` (`build.publish`), `src/lib/mylai/app-config.ts` and `README.md`.
- First release: push tag `v0.1.0`; the Release workflow builds the installers for Windows, macOS and Linux.
- Try the installed app on real Windows and macOS machines (window buttons, private Python on Windows, model download, autostart). Only the Linux build was started here.
- Code signing with the company certificates (January 2027): follow `docs/SIGNING.md`, then remove the unsigned notice from the README.
- Real training with Unsloth on a GPU machine: the service was tested here for start, status and stop with a stand-in worker; the real worker needs a GPU to be tried.
- Technical pages (Inference, Train, Settings) are complete in Italian and English; other languages show them in English. Menus, tutorial and help are in all 50.
