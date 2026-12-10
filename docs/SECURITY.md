# Security design

## Identity

- Sign-in uses **Firebase Authentication** on the existing TZSim Store project. This app creates
  no users, stores no passwords and keeps no parallel account list.
- The browser holds a Firebase ID token. Every API call sends it as `Authorization: Bearer …`.
- The server verifies the token signature against Google's public securetoken JWKS, plus issuer,
  audience, expiry and (when present) `sub`/`user_id` equality. **No service-account private key
  is used, stored or required.**

## Authorization — never trust the client

For every purchase and every download the server:

1. verifies the ID token;
2. reads the order **from Firestore with that same token**, so Firestore rules apply;
3. requires the owner field (`userId` by default, configurable) to equal the caller's UID — a
   mismatch returns `404`, so another customer's order id reveals nothing;
4. re-checks `status`, `paymentStatus` and `accessStatus` server-side, fail-closed: a missing
   field is treated as *not approved*;
5. resolves the package and confirms the file host is an allow-listed Firebase Storage host.

A client-side "approved: true" or an edited order id in the browser cannot produce a download.

## Short-lived download authorization

- `POST /api/download/authorize` returns `/api/download/stream?token=…`, never the storage URL.
- The token is HMAC-SHA256 signed (`DZ7_SIGNING_SECRET`), bound to `uid` + `orderId` + `productId`,
  and expires after `DZ7_DOWNLOAD_TTL` seconds (default 15 minutes).
- The stream endpoint re-verifies the signature, expiry and that the token's owner matches the
  authenticated caller. Tampering or expiry returns `403`.
- The package is proxied with `Range` passthrough, `accept-ranges: bytes`, and
  `cache-control: private, no-store`.
- The storage URL itself never reaches the browser; the proxy also refuses non-allow-listed hosts,
  so it cannot be used as an open relay.

## Integrity

- The server exposes the reference digest (`x-dz7-sha256`, and `expectedSha256` in the authorize
  response) and compares it with the client's digest in `POST /api/download/verify`.
- The client hashes incrementally while streaming (and when re-reading the stored file), so a
  5 GB package never has to fit in memory.
- A mismatch is reported as a mismatch. If the store has no published digest, the client says
  integrity could not be confirmed rather than claiming success.

## Transport and headers

- CSP `default-src 'self'` with explicit Firebase/Identity Toolkit origins; `object-src 'none'`,
  `frame-ancestors 'self'`.
- `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, no `x-powered-by`.
- Uploads/JSON bodies limited to 64 kB; download responses are streamed.
- Filenames are sanitised before use in `content-disposition`.

## Firestore rules

[`firebase/firestore.rules`](../firebase/firestore.rules) is a **reference**: customers can read
only their own orders, only admins write approval/payment/download fields, products are readable
catalogue data. Merge it with your live rules — deploying it unchanged could remove admin paths
your website still needs. It is not deployed by this app.

## Honest limits

- Once a file is on a customer's device it can be copied. Nothing here claims otherwise; the goal
  is to stop unauthorised *acquisition*, not copying of a legitimately downloaded file.
- The demo mode (`DZ7_DEMO_MODE=1`) is for local QA only. It reads no real data and its products
  are prefixed `DEMO`. Never enable it in production.
- `DZ7_SIGNING_SECRET` must be set to a long random value in production; otherwise a random
  per-process value is generated and authorizations stop validating after a restart.
