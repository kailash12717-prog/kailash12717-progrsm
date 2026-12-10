# Schema mapping — what the client reads from your store

The client must never invent your database layout, so every collection and field name lives in
one configuration layer: [`server/config.js`](../server/config.js) (`DEFAULT_SCHEMA`), overridable
with `DZ7_SCHEMA_JSON`, `DZ7_SCHEMA_FILE` or `DZ7_USER_FIELD` — no code change and no rebuild of
business logic required.

## What was verified on your live site

Recovered from the public pages of <https://tzsim-store.web.app/> (Firebase project `tzsim-store`):

**Collection `orders`** — fields seen in your own customer page:

| Field | Meaning | Status |
| --- | --- | --- |
| `orderId` | order reference shown to the customer | confirmed |
| `userId` | **owner of the order** (used for ownership checks) | confirmed |
| `productId` | product document id | confirmed |
| `productName` | display name | confirmed |
| `productPrice` | price at order time | confirmed |
| `status` | order status | confirmed |
| `paymentStatus` | payment status | confirmed |
| `accessStatus` | access grant flag | confirmed |
| `downloadLink` | package location | confirmed |

**Collection `products`** — fields seen on your store page: `name`, `image`, `category`, `price`.

## What I could NOT verify — please confirm these mappings

These are the values the download manager needs. The app already falls back to several common
aliases and degrades gracefully (it says "no package attached" instead of guessing), but for real
packages please confirm:

1. **File size** — which product/order field holds the ZIP size in bytes?
   Tried: `fileSize`, `fileSizeBytes`, `size`, `sizeBytes`, `bytes`, `packageSize`, `zipSize`.
2. **Version** — which field holds the product version string?
   Tried: `version`, `productVersion`, `currentVersion`, `ver`.
3. **SHA-256** — is there a published digest for the ZIP?
   Tried: `sha256`, `hash`, `checksum`, `digest`, `fileHash`.
   If you have none, the client still downloads and reports that integrity cannot be confirmed
   against a reference; add the field when convenient.
4. **Image URL** — does `products.image` hold a Storage URL, a `/images/...` path, or a relative
   filename? (The client accepts all three and prefixes the store host for paths.)
5. **Download location** — does `orders.downloadLink` (or a product field) contain a Firebase
   Storage URL / gs:// path / signed URL? Only `https://…firebasestorage.googleapis.com`,
   `https://firebasestorage.googleapis.com`, `https://storage.googleapis.com` and hosts listed in
   `DZ7_ALLOWED_HOSTS` are accepted — this prevents the proxy from being used against arbitrary sites.
6. **Category labels** — are categories free text (`Route`, `LHB Coach`, …) or codes?
7. **Status vocabulary** — which exact strings mean approved/paid?
   Defaults treated as approved: `approved`, `completed`, `paid`, `delivered`, `success`,
   `successful`, `granted`, `active`, `yes`, `true`, `1`.
   Defaults treated as rejected: `rejected`, `cancelled`, `canceled`, `declined`, `failed`,
   `refunded`, `blocked`, `denied`.
   If your admin panel writes something else (e.g. `Approve`), map it here.

## How to apply a mapping

Either add environment values in **Settings → Environment variables**:

```bash
DZ7_USER_FIELD=userId
DZ7_SCHEMA_JSON={"orders":"orders","products":"products","order":{"fileSize":["packageSizeBytes"],"version":["buildVersion"]}}
```

or point at a JSON file with `DZ7_SCHEMA_FILE=./config/schema.json` using the same shape.

## Safety behaviour when a mapping is wrong

- Ownership: the server reads orders **with the customer's own ID token**, then additionally
  requires the owner field to equal that customer's UID. A mismatch returns `404`.
- Approval: `status`, `paymentStatus` and `accessStatus` are all checked server-side; a missing
  field counts as *not approved* (fail-closed). The browser cannot change this.
- Files: an unmapped/absent `downloadLink` produces a clear `409` message instead of a broken
  download. An unreachable or disallowed host produces a `502`/`403`, never a silent success.
