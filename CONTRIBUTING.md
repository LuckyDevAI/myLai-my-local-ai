# Contributing to myLai

Thank you for helping. myLai is free and open source (Apache-2.0).

## Run it from source

```bash
bun install                 # or: npm install
bun run build               # builds the interface (into .output/, or dist/ inside Lovable)
cd electron && npm install
npm start                   # copies the built interface and opens the desktop app
```

`bun run dev` opens the interface alone in a browser: useful for layout work, but the engine,
hardware detection and downloads exist only in the desktop app.

## Tests

```bash
bunx vitest run                         # CSV reader, token rule, 50 languages, model fit
python trainer/tests/test_server.py     # the training service really stops a job
node electron/test/engine-e2e.cjs       # downloads colibri, measures this machine (needs network)
```

## Where things are

- `src/lib/mylai/` logic, one concern per file (CSV, dataset, simulators, hardware, trainer client)
- `src/components/mylai/` the interface; `views/` holds one file per page
- `src/lib/i18n/core/` one JSON per language (50), all with the same keys
- `electron/` the desktop app: `main.cjs`, `preload.cjs`, `lib/` (engine, Python, updates, token vault)
- `trainer/` the optional real training service (Python)

## Rules

- Interface text in normal sentence case. No email addresses in the app.
- Never write hardware figures in the code: they come from the user's machine.
- Never store or send the Hugging Face token in clear text.
- A simulated run must always say it is a simulation.
- Do not modify colibri's files; keep its LICENSE, NOTICE and THIRD_PARTY_NOTICES.
- A new interface string in `src/lib/i18n/core/en.json` needs the same key in all 50 files
  (the test fails otherwise).

## Pull requests

Small, focused pull requests with a short description of what changes for the user. By
contributing you agree that your contribution is licensed under Apache-2.0.
