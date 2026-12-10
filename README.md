# DANGER_ZONE_7 CLIENT

**YOUR PURCHASED TRAINZ CONTENT**

A companion **download manager** for the existing TZSim Store (<https://tzsim-store.web.app/>).
It does not sell anything, does not take payments and does not create accounts: customers sign
up, order and pay on the store, the store administrator approves the order, and only then does
the package appear in this client.

Target game: **Trainz Simulator 1.3.7 (Android)**.

---

## What this app does

| Screen | Purpose |
| --- | --- |
| **Login** | Signs in with the existing TZSim Store Firebase account, password reset, sign out. |
| **My Downloads** | Every purchase the backend confirms as approved — image, name, category, size, version, status, DOWNLOAD. |
| **Downloading** | Live percentage, MB/GB downloaded, total size, speed, pause, resume, cancel, error + retry. |
| **Completed** | Verified packages, version info, re-verify integrity, Save copy, installation handoff, Open Trainz (only when verified). |
| **Account** | Customer e-mail, UID, verification state, account status, sign out. |

Products are never hardcoded. Anything the administrator approves in Firestore shows up
automatically — routes, locomotives, LHB/ICF coaches, Vande Bharat sets, wagons, scenarios,
stations, track and signals, buildings, scenery, asset packs or any future add-on.

## How the workflow is enforced

```
Store signup/order/payment  →  admin approval in Firestore  →  DANGER_ZONE_7 CLIENT
                                                                    │
                            Firebase ID token (the customer's own)  │
                                                                    ▼
                     /api/purchases      re-reads the order server-side
                     /api/download/authorize  re-checks approval, issues short-lived token
                     /api/download/stream     Range-capable proxy, storage URL never exposed
                     /api/download/verify     compares the client SHA-256 with the reference
```

A client-side "approved" flag is never trusted: the server re-reads the order with the
customer's own ID token, so Firestore security rules and the approval state both apply.

## Quick start

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

`npm start` serves the built client and the API from one Node process on `0.0.0.0:$PORT`.

The app is pre-wired to the **live TZSim Store Firebase project** (`tzsim-store`), whose public
web config is already public on your website. Nothing else is required to sign in with a real
store account. See [docs/INSTALL.md](docs/INSTALL.md) for environment overrides, demo mode and
the Android build.

## Documentation

- [docs/INSTALL.md](docs/INSTALL.md) — beginner-friendly setup, configuration, running
- [docs/SCHEMA_MAPPING.md](docs/SCHEMA_MAPPING.md) — **the field mappings this app needs from you**
- [docs/TESTING.md](docs/TESTING.md) — automated tests and manual test script
- [docs/ANDROID_APK.md](docs/ANDROID_APK.md) — Capacitor + APK build instructions
- [docs/SECURITY.md](docs/SECURITY.md) — authorization design and rules
- [firebase/firestore.rules](firebase/firestore.rules) — reference rules (review before deploying)

## Honest status

**Implemented and tested in this repository**

- Firebase Authentication sign-in with existing store accounts (no user creation, no passwords stored).
- Server-verified purchase list, ownership check, approval/payment/access re-check.
- Short-lived HMAC-signed download authorization (no permanent private URLs).
- Streaming download proxy with HTTP Range support, ZIP passthrough, live progress and speed.
- Incremental SHA-256 for large files (no whole-file buffering), server-side digest comparison.
- Pause / resume (Range restart), cancel with partial cleanup, automatic retry with backoff, 401 re-auth.
- Storage sinks: Capacitor Filesystem (Android), OPFS (browser, chunked), memory fallback.
- Integrity verification, Save copy, installation handoff steps, gated Open Trainz button.

**Requires your data or a real device — not verified here**

- Real product fields that were not discoverable on the public site: file size, version,
  SHA-256, image URL and the storage download link. Until they are mapped, the client shows the
  real values it can read and clearly reports that a package is not attached yet.
  → see [docs/SCHEMA_MAPPING.md](docs/SCHEMA_MAPPING.md).
- Firestore security rules must be reviewed and deployed by you (they affect the live store).
- Actual Trainz 1.3.7 import behaviour and the `trainz://` launch scheme on a real device.
  The Open Trainz button only appears after Android confirms a launch method.
- APK packaging: the Capacitor configuration is included; building the APK needs Android
  Studio / SDK on your machine, which is outside this environment.

Nothing in this app fakes a payment approval, a download or a successful installation.
