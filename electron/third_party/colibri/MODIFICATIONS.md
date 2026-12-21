# colibri in myLai: what is used and what was changed

myLai uses the **colibri** inference engine, version 2.4.0
(https://github.com/JustVugg/colibri, release
https://github.com/JustVugg/colibri/releases/tag/v2.4.0),
Copyright 2026 Vincenzo Fornaro, licensed under the Apache License, Version 2.0.

## How it is used

- myLai does **not** recompile colibri and does not copy its source code into
  this repository. At first start the app downloads the official prebuilt
  archive for the user's platform from the colibri release page, checks its
  SHA-256 against the value published with the release, and unpacks it,
  unmodified, into the user's data folder.
- myLai starts the engine with `coli serve` and talks to it through its
  OpenAI-compatible API on `http://127.0.0.1:8000/v1`.
- myLai runs colibri's own `setup_hw.py`, `model_fit.py` and `setup_catalog.py`,
  unmodified, through a small wrapper (`electron/py/mylai_probe.py`, part of
  myLai) that prints their results as JSON.
- Models are downloaded with colibri's own `coli setup`.

## Modifications

**None.** No colibri file is modified. The files in this folder (`LICENSE`,
`NOTICE`, `THIRD_PARTY_NOTICES.md`) are verbatim copies from colibri v2.4.0 and
are copied next to the unpacked engine on the user's machine, because the
release archives carry only `LICENSE`.

## Additions that are myLai's own work (not part of colibri)

- the desktop application, its interface, name and logo ("myLai");
- the Train page and the optional training service (`trainer/`);
- the hardware probe wrapper `electron/py/mylai_probe.py`.

The names "colibri" and "Unsloth" belong to their owners; myLai is not
affiliated with or endorsed by them.
