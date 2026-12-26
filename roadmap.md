# myLai roadmap

Open tasks (each waits on something outside this project):

- Release 0.1.1: the code is ready (version set in `electron/package.json`), not tagged and not published. The owner starts the Release workflow in `LuckyDevAI/myLai-my-local-ai`. The published release is still v0.1.0 (21 December 2026, Windows and Linux only, no macOS package): its installers have no training service key, no Chat fix, no Statistics, no dictation, and run on Electron 33.
- Electron 45 with electron-builder 26 and electron-updater 6.8: main and preload were checked against Electron's breaking changes and the app was started here on Linux, but the installers themselves are built only by the Release workflow, which was not run. Check the first 0.1.1 build on each system, and the update from 0.1.0 to 0.1.1 (the saved Hugging Face token must still be readable after the move to the asynchronous keychain API).
- Build tools only (not shipped in the app): `npm audit` in `electron/` still reports minimatch, semver and tar inside electron-builder 26.18.0, its latest version; they go away when electron-builder updates them. The shipped dependencies report nothing.
- 0.2.0, step 1 of 3 "Private documents" is built (saved conversations, local PDF/Word/TXT/MD attachments, Markdown answers); steps 2 and 3 wait for the owner's instructions. The version number is still 0.1.1 and nothing is tagged or published.
- Private documents, not verified here: answers of a real model about an attached file (the engine was replaced by a stand-in in the checks), very large real PDFs (speed and memory near the 50 MB limit), PDFs in Chinese, Japanese or Korean whose fonts need pdf.js character maps (not bundled: their text may come out wrong), drag and drop of files in the installed apps, and Windows/macOS.
- Try microphone permissions and speech-model setup in installed Windows/macOS/Linux apps: needs the new desktop release and physical microphones. Here real Whisper base transcription passed with socket connections blocked, and Chromium capture/stop/cancel passed with a fake microphone and a stub desktop bridge; native system permission dialogs were not exercised.
- Try the installed app on real Windows and macOS machines (window buttons, private Python on Windows, model download, autostart). Only the Linux build was started here.
- Code signing with the company certificates (January 2027): follow `docs/SIGNING.md`, then remove the unsigned notice from the README.
- Real training with Unsloth on a GPU machine: the service was tested here for start, status and stop with a stand-in worker; the real worker needs a GPU to be tried.
- Technical pages (Inference, Train, Settings) are complete in Italian and English; other languages show them in English. Menus, tutorial and help are in all 50.

