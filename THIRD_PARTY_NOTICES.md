# Third-party notices

myLai is Apache-2.0. It uses or downloads the following third-party software.

| Component | Use in myLai | License |
| --- | --- | --- |
| [colibri](https://github.com/JustVugg/colibri) v2.4.0, © 2026 Vincenzo Fornaro | Inference engine. Official release files downloaded at first start, verified by SHA-256, unmodified, not recompiled. | Apache-2.0. Its own notices: `electron/third_party/colibri/` |
| [python-build-standalone](https://github.com/astral-sh/python-build-standalone) (CPython 3.12) | Private Python, downloaded only when the user asks myLai to add it. | PSF-2.0 and others, see the project |
| [Electron](https://www.electronjs.org/) and electron-updater | Desktop window and updates. | MIT |
| React, TanStack Router/Start, Radix UI, Tailwind CSS, lucide-react, sonner | Interface. | MIT / ISC |
| [flag-icons](https://github.com/lipis/flag-icons) | Flags in the language picker. | MIT |
| Unsloth, transformers, peft, datasets, torch (optional) | Used only by the optional training service in `trainer/`, installed separately by the user. | Apache-2.0 / BSD-3-Clause |

Models are downloaded by the user from their publishers through colibri's catalog; each model
has its own license, shown by its publisher.

"colibri" and "Unsloth" are names of their respective owners. myLai is not affiliated with or
endorsed by them.
