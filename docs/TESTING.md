# Testing

## Automated tests

```bash
npm test
```

This runs two suites with the built-in Node test runner:

| File | Covers |
| --- | --- |
| `tests/sha256.test.js` | Incremental SHA-256 matches Node's `crypto` for empty, short, 1 MiB and odd-chunk payloads. |
| `tests/api.test.js` | Spawns the real server in demo mode and checks: health, unauthenticated rejection, forged token rejection, approved-only purchase list, pending order blocked (`403`), foreign order id hidden (`404`), short-lived authorization (no absolute storage URL), real ZIP streaming, `206` Range resume, tampered token rejection, integrity match/mismatch, malformed digest rejection, app shell served. |

The API suite needs no Firebase project, no credentials and no network: it uses the labelled
demo packages, which are genuine ZIP archives with real digests.

Build check:

```bash
npm run build
```

## Manual test script (5 minutes)

Run the app in demo mode:

```bash
npm run build
DZ7_DEMO_MODE=1 DZ7_SIGNING_SECRET=local-demo-secret npm start
```

1. **Login** — press *Explore demo session*. The screen shows the demo badge; no real account is used.
2. **My Downloads** — four `DEMO ·` products appear with image, category, size, version and status.
   The pending order shows a locked state and explains why.
3. **Download** — press DOWNLOAD on an approved product. The Downloading screen shows a live
   percentage, MB downloaded / total, and speed. The bar reaches 100 % and integrity is verified.
4. **Pause / resume** — start another download and press Pause; speed drops to zero and the state
   reads paused. Press Resume; it continues from the stored bytes (Range request).
5. **Cancel** — cancel a download; the partial file is removed and the state reads cancelled.
6. **Completed** — the finished package appears with version, a *Verify integrity* button (returns
   a match), *Save copy*, and the installation handoff.
7. **Installation handoff** — open it and read the Trainz 1.3.7 steps. *Open Trainz* is hidden in
   the browser and only appears in the Android app after launch verification succeeds.
8. **Account** — shows the customer identity, storage backend in use, account status, sign out.
9. **Sign out** — returns to Login and clears purchases from the screen.

## Testing with real accounts and orders

1. Set `DZ7_SIGNING_SECRET` and leave `DZ7_DEMO_MODE` unset.
2. Sign in with a TZSim Store customer account that has an **approved** order.
3. Confirm the product appears with real data. If a field is missing (size, version, digest) the
   UI says so instead of inventing it — map it per [SCHEMA_MAPPING.md](SCHEMA_MAPPING.md).
4. Confirm a **pending/rejected** order stays locked and `POST /api/download/authorize` returns `403`.
5. Confirm a second account cannot see the first account's orders.

## What automated tests do NOT prove

- Real Firebase sign-in, real Firestore rules and real Storage downloads (they need your project).
- Actual Trainz 1.3.7 import behaviour and `trainz://` launching (needs a physical Android device).
- A 5 GB package end-to-end (demo packages are small; the engine is chunk-streamed and hashes
  incrementally, but a real multi-GB run on the target device is the real test).
