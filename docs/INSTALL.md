# Installation (beginner friendly)

You need **Node.js 20 or newer** (LTS recommended). Nothing else for the web version.

## 1. Get the code and install

```bash
git clone <your-repository-url>
cd <repository-folder>
npm install
```

## 2. Build the client

```bash
npm run build
```

This creates the `dist/` folder that the server serves.

## 3. Start the app

```bash
npm start
```

Open <http://localhost:3000>.

The app already points at your live Firebase project (`tzsim-store`), whose public web
configuration is embedded in your public store pages. You can sign in with a real TZSim Store
account immediately.

## 4. Optional configuration

Add these in **Settings → Environment variables** (hosted) or a local `.env` file
(see `.env.example`):

| Name | Why |
| --- | --- |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` | Only to point the client at a different Firebase project. |
| `DZ7_SIGNING_SECRET` | Long random value that signs short-lived download authorizations. Set it in production. |
| `DZ7_DOWNLOAD_TTL` | Authorization lifetime in seconds (default `900`). |
| `DZ7_USER_FIELD` | Owner field in your orders collection (default `userId`). |
| `DZ7_SCHEMA_JSON` / `DZ7_SCHEMA_FILE` | Override collection/field names. See [SCHEMA_MAPPING.md](SCHEMA_MAPPING.md). |
| `DZ7_ALLOWED_HOSTS` | Extra package hosts beyond Firebase Storage. |
| `DZ7_DEMO_MODE` | `1` serves clearly labelled sample data for local QA. Never in production. |

No Firebase **Admin** credentials, service-account key or payment secret is needed anywhere.
The server verifies customer ID tokens against Google's public keys and reads Firestore with the
customer's own token, so your existing security rules still apply.

## 5. Try it without real orders (optional)

```bash
DZ7_DEMO_MODE=1 DZ7_SIGNING_SECRET=local-demo-secret npm start
```

Open the app and press **Explore demo session**. You get four `DEMO ·` sample orders: three
approved (real ZIP files, real SHA-256) and one pending that stays locked — the pending one
demonstrates that an unapproved order cannot be downloaded.

## 6. Android

The same `dist/` output is wrapped by Capacitor. See [ANDROID_APK.md](ANDROID_APK.md).

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| "The client bundle has not been built yet" | Run `npm run build`, then restart the server. |
| Sign-in fails with `auth/invalid-credential` | Wrong password, or the account exists only on the store — use the same e-mail and password as the website. |
| "This order is not approved for download yet" | The administrator has not approved the order, or `status`/`paymentStatus`/`accessStatus` uses vocabulary not yet mapped — see [SCHEMA_MAPPING.md](SCHEMA_MAPPING.md). |
| "The administrator has not attached a package file" | The product/order has no `downloadLink` yet. |
| "Could not start the download" (502/403) | The package host is not Firebase Storage and is not in `DZ7_ALLOWED_HOSTS`. |
| Downloads restart after a server restart | Set a stable `DZ7_SIGNING_SECRET`; without it a random per-process secret is used. |
