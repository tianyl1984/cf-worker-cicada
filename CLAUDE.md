# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is **bun** (use `bun`, not `npm`).

```sh
bun install          # install dependencies
bun run dev          # Vite dev server with hot reload; sets VITE_DEV_MODE=true (bypasses auth)
bun run build        # production build (Vite) -> dist/
bun run preview      # build, then run the Worker locally via `wrangler dev`
bun run deploy       # build, then `wrangler deploy` to Cloudflare
```

There is no test runner or linter configured. CI (`.github/workflows/build.yml`) builds and deploys to Cloudflare Workers on every push to `master`, using the `CLOUDFLARE_API_TOKEN` secret.

## Architecture

A Vue 3 SPA served by a single Cloudflare Worker. The Worker handles auth + API; everything else is served as a static SPA. The `@cloudflare/vite-plugin` integrates the Worker into Vite for local dev, so the frontend and backend run together with one `bun run dev`.

### Routing split (wrangler.jsonc)

`assets.run_worker_first` decides what hits the Worker vs. static assets:

- `/login*`, `/logout`, `/api/*` → handled by the Worker (`server/index.js`)
- everything else → static SPA assets, with `not_found_handling: single-page-application` (client-side routing via vue-router, currently only `/`)

### Backend (`server/`)

- `index.js` — entry. Wraps every request in try/catch (returns 500 + message on throw). Runs `auth.checkAuth` first; if it returns a `resp`, that response short-circuits.
- `auth.js` — cookie-session auth backed by the `authdata` KV namespace:
  - Dev mode (`VITE_DEV_MODE === 'true'`) bypasses auth with a fake user.
  - API token auth: `?token=...` checked against the comma-separated `api-token` KV value.
  - Browser flow: reads `uid` cookie → loads `login-user-${uid}` from KV. Missing/expired → returns a JSON `{ error: 302, location }` pointing at the external auth server (KV key `auth_server`) with a `/login?callback=...`. `/login?token=...` exchanges a `token-${token}` KV entry for a new `uid` session (30-day TTL); `/logout` deletes the session.
- `service.js` — **RPC-style dispatch table.** `index.js` strips the `/api/` prefix and calls `service[method](body, env, ctx)`. Add a backend endpoint by exporting a method here; it's reachable at `POST /api/<methodName>`. Unknown method → `{ error: 404 }`. `/api/user` is special-cased in `index.js`.
- `util.js` — response helpers (`jsonResp`/`textResp`), id/time helpers, and `getEnvData`/`saveEnvData` which JSON-(de)serialize against the **`data`** KV namespace.
- `dataUtil.js` — domain logic for subscription data: parses JSON config (`api_site` object or array form), validates `{id,name,url}`, and Base58-encodes a subscription payload.

Two KV namespaces are bound (see wrangler.jsonc): **`authdata`** (sessions/tokens) and **`data`** (app data).

### Frontend (`src/`)

- `api/index.js` — all calls go through `_doFetch`, which **POSTs JSON to `/api/<method>`** (matching the backend dispatch). It auto-shows a loading overlay + success toast, and interprets the error protocol: `error: 302` → `window.location` redirect (the auth bounce), `error: 404` → alert, HTTP 500 → alert with body text. `VITE_BASE_URL` prefixes requests.
- `composables/` — app-wide singleton state via module-level `ref`s (`useLoading`, `useSuccessToast`, `useConfirm`). The matching components (`LoadingOverlay`, `SuccessToast`, `ConfirmDialog`) are mounted once in `App.vue`.
- `router/`, `views/`, `main.js` — standard Vue 3 + vue-router setup. `@` aliases `src/` (vite.config.js + jsconfig.json).

## Conventions

- Indentation is **4 spaces** for `.js`/`.mjs`/`.vue`; max line length 150 (`.editorconfig`).
- New backend endpoints: export a function from `server/service.js` (no manual route wiring). Call it from the frontend via a new function in `src/api/index.js` using `_doFetch('/api/<method>', body)`.
- UI text and code comments in this repo are in Chinese.

## doc目录

- 存放设计文档，格式： design-xx-20260618.md 其中：xx 代表具体业务，日期按真实时间
