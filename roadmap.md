# myLai roadmap

Open tasks (each waits on something outside this project):

- Include the latest interface changes (answer copying, help instructions, Statistics and local Chat dictation) in a new desktop release: the owner starts the Release workflow in `LuckyDevAI/myLai-my-local-ai`. Existing v0.1.0 installers do not include these changes.
- Try microphone permissions and speech-model setup in installed Windows/macOS/Linux apps: needs the new desktop release and physical microphones. Here real Whisper base transcription passed with socket connections blocked, and Chromium capture/stop/cancel passed with a fake microphone and a stub desktop bridge; native system permission dialogs were not exercised.
- Try the installed app on real Windows and macOS machines (window buttons, private Python on Windows, model download, autostart). Only the Linux build was started here.
- Code signing with the company certificates (January 2027): follow `docs/SIGNING.md`, then remove the unsigned notice from the README.
- Real training with Unsloth on a GPU machine: the service was tested here for start, status and stop with a stand-in worker; the real worker needs a GPU to be tried.
- Technical pages (Inference, Train, Settings) are complete in Italian and English; other languages show them in English. Menus, tutorial and help are in all 50.

