---
allowed-tools: Bash(node:*)
description: Query CouchDB (read-only) — list databases or fetch documents
---

## Your task

The user invoked `/couchdb` with the following arguments: $ARGUMENTS

Help the user query CouchDB (read-only) using the scripts in `{{REPO_ROOT}}/couchdb/`.

### Tools available

**List databases** (previews first 20; add `--all` for the full list):
```
node {{REPO_ROOT}}/couchdb/index.js [--prod] [--region <code>] [--all]
```

**Query a database:**
```
node {{REPO_ROOT}}/couchdb/query.js [--prod] [--region <code>] --db <database> [--id <docId> | --prefix <p> | --selector '<json>'] [--fields '<json array>'] [--limit <n>]
```

- `--id <docId>` fetches a single document by `_id`
- `--prefix <p>` fetches documents whose `_id` starts with `<p>` (e.g. `--prefix role_`) — **prefer this** when the doc-id convention allows; it ranges over the primary index
- `--selector '<json>'` runs a Mango query via `POST /{db}/_find` — no Mango indexes exist on these servers, so this full-scans the DB; fine for small per-restaurant DBs, avoid on big ones
- No mode flag lists documents via `_all_docs` (with `include_docs=true`)

### How to respond

1. If `$ARGUMENTS` is empty or vague, list the databases first, then ask the user which database/document they're after.
2. If the user names a restaurant or entity, start by listing databases to find the matching one, then explore its documents (`_all_docs` with a small limit) to learn the doc shape before writing Mango selectors.
3. After fetching data, summarize the results clearly. If output is large, highlight key fields or patterns.
4. Offer to refine the query (different selector, higher limit, another database) if helpful.

### Flags

- Add `--prod` to any command to target production CouchDB instead of dev.
- Add `--region <code>` for non-Malaysia regions (e.g. `--region bn` for Brunei). Default (no flag) is Malaysia.
- Default limit is 20 documents. Use `--limit` to override.
- These scripts are READ-ONLY — never attempt writes/updates through them.

### Data model (mapped from dev, 2026-07)

Databases follow a one-DB-per-entity pattern (~5.7k DBs on dev):

- `business_<mongoObjectId>` — business-level docs: `mMenuV3_*`/`mMenuV4_*` (menu versions), `mInventoryV1_*`, `promotion_<id>`, `usersMeta`, `publishMenuMeta`, `receiptInfo`, `receiptTemplate_*`
- `restaurant_<mongoObjectId>` — per-outlet operational docs: `bill_*`, `record_*`, `drawer_*`, `mSlot_*`, `role_*`, `user_*`, `masterUser_*`, `paymentType_*`, `printTemplateV4_*`, `restaurantSetting`, `mProfile`, `layout_*`, `counter_*`, `stock*`, `queues_*`
- `warehouse_<mongoObjectId>` — warehouse docs

Doc conventions:

- `_id` format is `<type>_<ISO timestamp>_<suffix>` or `<type>_default_<name>` (e.g. `role_default_admin`)
- Docs carry a boolean type flag: `type_role: true`, `type_user: true`, `type_bill: true`, … — use these in Mango selectors
- Roles live in the **restaurant** DB as `role_*` docs: `{ name, permissions: [], type_role: true }`
- POS users live in `business_<id>/usersMeta` (a single doc with a `users` array); each user has `restaurantRole: [{ restaurantId, roleId }]` linking to `role_*` docs in the corresponding `restaurant_<restaurantId>` DB. Restaurant DBs also hold per-outlet `user_*` / `masterUser_*` copies.
- Restaurant DBs have `_design/type_*` views (e.g. `type_user_passcode`, `type_bill_status`) for common lookups

**Typical flow for "restaurant X's role Y":** resolve the restaurant's Mongo ObjectId (via `/mongo` or `/portal-user` if only a name is known) → query `restaurant_<id>` with `--prefix role_` (or `--selector '{"type_role": true}'`), or fetch `role_default_admin` etc. by `--id`. Note default roles use `<type>_default_*` ids, so a `--prefix role_` scan catches both custom (timestamped) and default roles.
