# Code signing (to add when the company certificates are ready)

Until then the release workflow produces **unsigned** builds, and the README says so.
Nothing in the code needs to change: add these repository secrets
(GitHub → Settings → Secrets and variables → Actions) and the next release is signed.

## Windows

| Secret | Value |
| --- | --- |
| `WIN_CSC_LINK` | The code-signing certificate (`.pfx`) encoded in base64 |
| `WIN_CSC_KEY_PASSWORD` | Its password |

An OV or EV certificate issued to the company. With a certificate on a hardware token or a
cloud HSM (now the norm for new certificates), sign with the provider's tool instead: set
`win.signtoolOptions` / a custom `sign` script in `electron/package.json` → `build.win`.

## macOS

| Secret | Value |
| --- | --- |
| `MAC_CSC_LINK` | "Developer ID Application" certificate (`.p12`) in base64 |
| `MAC_CSC_KEY_PASSWORD` | Its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | For notarization |

Then add `"notarize": true` under `build.mac` in `electron/package.json`. Hardened runtime and
the entitlements file (`electron/build/entitlements.mac.plist`) are already configured.
Once macOS builds are signed, automatic updates can be enabled there too: remove the
`process.platform !== "darwin"` condition in `electron/lib/updates.cjs`.

## After signing

Remove the "Unsigned builds" notice from `README.md`.
