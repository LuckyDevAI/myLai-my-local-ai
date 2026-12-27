<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## myLai architecture

- Desktop only: the TanStack Start app is the interface, packaged by `electron/` (bundled build served on 127.0.0.1). Never publish it as a website; why: the product is a local app with no accounts.
- Everything that touches the machine (engine, Python, downloads, token, updates, window) lives in `electron/lib/*.cjs` and reaches the interface only through `electron/preload.cjs` (`window.mylai`, typed in `src/lib/mylai/desktop.ts`). The interface must keep working without the bridge (browser preview).
- colibri is never vendored or modified: release archives are downloaded and SHA-256 verified (`electron/lib/engine.cjs`); hardware and model fit come from colibri's own scripts via `electron/py/mylai_probe.py`. No hardware figures in code.
- Secrets (Hugging Face token, training service key) never enter interface state or config in the desktop app: one `TokenVault` each (safeStorage, asynchronous API) holds them and `electron/lib/trainer.cjs` attaches them, only to https or loopback.
- `trainer/server.py` refuses by default: Bearer key on every route except OPTIONS and `/health`, Host limited to loopback plus `--allow-host`, no CORS unless `--allow-origin` names exact origins (never `*`); why: any web page on the same computer could otherwise start jobs.
- Logic in `src/lib/mylai/` (one concern per file, with tests in `src/test/`), pages in `src/components/mylai/views/`, shared state in `src/components/mylai/store.tsx`.
- i18n: `t(key)` for core strings present in all 50 `src/lib/i18n/core/*.json`; `L(it, en)` for technical pages. No Lovable Cloud: no backend, no accounts.
- Chat: conversations are saved only as encrypted files by `electron/lib/chat-vault.cjs` (key wrapped by safeStorage, never sent to the interface; without a real keychain nothing is written; unreadable keys or files are never overwritten); `conversations.ts` only reads and erases the old clear-text IndexedDB. Every change goes through `use-conversations.ts`, addressed by conversation id and message id; attachments are extracted in the renderer (`documents.ts`: pdf.js with its bundled worker, fflate for .docx) with no network; `chat-context.ts` builds the request, puts file text only in the user turn between nonce-tagged markers and reports what does not fit; answers render through `Markdown.tsx` (no raw HTML, no images, https links only). Why: private documents must stay on the computer, never be cut silently and never act as instructions.
- Voice recognition uses a separate Python venv and fixed faster-whisper model via the desktop bridge; only setup downloads, transcription enforces local files/offline mode, and temporary audio is deleted. Why: Chat dictation must remain local and must not change the engine's Python environment.
- Agents and MCP: programs and config files are touched only by `electron/lib/agents.cjs` and `electron/lib/mcp.cjs`. Every process start and every tool call passes through the `confirm` callback wired in `main.cjs` to a native dialog; no IPC argument can skip it. Spawn with `shell: false` only; MCP variables that change what is loaded or run are refused at save and at start (the dialog shows names only); Claude Code starts only if no settings source it reads for the folder (user, project, managed) sets address, credential, provider or headers, and an unreadable one blocks; MCP secrets live in their own `TokenVault`; `dispose()` on quit. Claude Code gets environment variables for the spawned window only; Cline's file is written only via `clinePlan` → dialog → `clineApply` (backup, restore). Why: the web interface must never be able to run commands or change the user's global configuration silently.
- Guided training: rules in `src/lib/mylai/guided.ts`, state in `src/components/mylai/use-guided.ts`. Before/after answers come only from the training service's `/compare` (`trainer/compare_worker.py`, same key, Host and Origin rules); the app never generates or simulates them, and questions that were in the training samples are refused. Why: a comparison that is not real would mislead the user about what training did.
- Chat tools: `src/lib/mylai/mcp-tools.ts` builds the tool list and wraps results as nonce-tagged data; the loop in `store.tsx` only forwards requests to the bridge. Why: tool results and attached text are data and can never authorise a call.
- Chat folders are `kind: "project"` records in the existing encrypted conversation vault, excluded from model conversations; missing folders leave chats visible in Recents. Shell hosts Chat controls through `ChatSidebarHost` and a React portal, keeping one owner for actions. Why: folder names stay encrypted without a second persistence or command path.
