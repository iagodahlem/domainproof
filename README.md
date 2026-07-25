# DomainProof

[![CI](https://github.com/iagodahlem/domainproof/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/iagodahlem/domainproof/actions/workflows/ci.yml)

Domain-ownership verification as a service — prove control of a domain via
a DNS TXT record, API-first, for builders shipping "bring your own domain"
features (custom domains, SSO, email sending) without building the DNS UX
themselves.

- **Live app:** <https://domainproof.dev>
- **Docs:** <https://domainproof.dev/docs>
- **Demo:** <https://domainproof.dev/demo>

Every domain claim also mints its own hosted verification page
(`/verify/:token`) — an unauthenticated link you hand to whoever manages
the domain's DNS, even if they've never touched your product.

## Contents

- [Integration paths](#integration-paths)
- [Architecture](#architecture)
- [Environments](#environments)
- [Quickstart](#quickstart)
- [API](#api)
- [Development](#development)
- [Operations](#operations)

## Integration paths

Four ways to verify a domain, all built on the same public API. Each
section below is a glimpse — see the linked guide for the full picture.

### Public API + SDK

Call `/v1/*` directly, or use the typed [`@domainproof/sdk`](./packages/sdk):

```ts
import { DomainProof } from '@domainproof/sdk'

const domainproof = new DomainProof({
  apiKey: process.env.DOMAINPROOF_API_KEY!,
})
const { data, error } = await domainproof.domains.claim({ domain: 'acme.com' })
```

See [`packages/sdk`](./packages/sdk)'s README and the
[docs](https://domainproof.dev/docs) for the full request/response shapes.

### Hosted verification page

Hand a claim's `verificationUrl` to whoever manages the domain's DNS — no
account, no login, just a token-scoped page that shows the record, explains
it in plain language, and polls until it's verified. See
[Hosted verification page](https://domainproof.dev/docs/hosted-verification-page).

### Embeddable React component

Drop `<DomainVerification />` into your own frontend — renders the same
design system as the hosted page, no Tailwind setup required:

```tsx
import { DomainVerification } from '@domainproof/react'
import '@domainproof/react/styles.css'

export function ConnectDomain({ sessionToken }: { sessionToken: string }) {
  return <DomainVerification sessionToken={sessionToken} />
}
```

See [`packages/react`](./packages/react)'s README and the
[React guide](https://domainproof.dev/docs/react).

### MCP server

Let an AI agent claim and verify domains directly through tool calls —
hosted, or run locally over stdio:

```bash
claude mcp add --transport http domainproof https://mcp.domainproof.dev/mcp \
  --header "Authorization: Bearer $DOMAINPROOF_API_KEY"
```

See [`packages/mcp`](./packages/mcp)'s README and the
[MCP guide](https://domainproof.dev/docs/mcp).

## Architecture

```txt
packages/
  core/       # Pure domain logic: state machine, verification checks, DNS
              # resolver interfaces. Zero IO. Consumed by apps/api. Exports
              # shared types (e.g. DomainStatus) that sdk/web may import.
  ui/         # Internal, unpublished design system (tokens, components)
              # consumed by apps/web; also compiled straight into
              # packages/react's bundle at publish time, never a runtime
              # dependency of it.
  react/      # Embeddable hooks + <DomainVerification />, published to npm.
  sdk/        # Typed public-API client. Node/server-side, including Next
              # server components and actions.
  mcp/        # MCP server for agent integrations.
  cli/        # Scaffold only today — proves the build/bin wiring end to
              # end, no commands implemented yet.
apps/
  web/        # Next.js 15 (App Router) — the only Next app. Landing page
              # and project dashboard at the apex domain (project routes
              # live at the root, e.g. /<projectId>/..., not under a
              # /dashboard prefix), the hosted verification portal at
              # /verify/[token], hand-built docs at /docs, and a demo
              # consumer app at /demo that only calls the public SDK/API.
  api/        # Hono REST API on api.domainproof.dev.
```

pnpm workspaces + Turborepo, `catalog:` version pins in the root
`package.json`. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full layer
map and dependency rules.

### Three isolated auth planes

`apps/api` splits into three authentication planes, each its own path
prefix (and, in production, its own host — see [Environments](#environments)):

| Plane     | Prefix         | Auth                                                     | Who calls it                                                  |
| --------- | -------------- | --------------------------------------------------------- | ---------------------------------------------------------------- |
| Dashboard | `/dashboard/*` | Clerk session (`Authorization: Bearer <session token>`)   | The DomainProof dashboard, on the signed-in builder's behalf     |
| Public    | `/v1/*`        | Project API key (`dp_test_...` / `dp_live_...`)           | The SDK, MCP server, direct integrations                         |
| Frontend  | `/frontend/*`  | Per-claim `frontendToken` — no session, no api key        | The hosted verification page, and `<DomainVerification />`       |

No plane accepts another plane's credential, and there's no privileged
backdoor — the hosted MCP endpoint, for instance, is just another Public
API caller using the caller's own key. See [API](#api) below for the full
endpoint table.

### Sandbox domains — zero real DNS

Any domain ending in `.test` is routed to an in-memory fixture resolver
instead of real DNS (`apps/api/src/infra/dns/sandbox.ts`) — the whole
verification flow, including failure and recovery states, runs locally
with nothing to publish anywhere. See [Sandbox domains](#sandbox-domains)
below for the full table of journeys.

DNS TXT is the only verification method wired up today — an HTTP
well-known-file check exists in `packages/core` but isn't wired to any
route or UI yet.

### How it fits together

```txt
    Builder's server ──┐
    MCP client ──► mcp ─┤
                        ▼
             ┌────────────────────────────────┐
             │ v1        (API key)             │
             │ dashboard (Clerk session)       │◄── Dashboard (browser)
             │ frontend  (per-claim token)     │◄── Hosted page, <DomainVerification />
             └────────────────┬─────────────────┘
                              │
                 core state machine (pure)
               claim → pending → verified
                      ↘ failed / temporarily_failed
                              │
             ┌────────────────┼─────────────────┐
             ▼                ▼                  ▼
         Postgres        DNS checks            events
         (Drizzle)   (.test sandbox or   ──► signed webhooks
                       real resolver)    ──► email (Resend)
```

## Environments

|                             | URL                                                                  |
| --------------------------- | --------------------------------------------------------------------- |
| Web (production)            | <https://domainproof.dev>                                            |
| Public API (production)     | <https://api.domainproof.dev> — serves `/v1/*` only                  |
| Dashboard API (production)  | `dashboard.api.domainproof.dev` — serves `/dashboard/*` only (live)  |
| Frontend API (production)   | `frontend.api.domainproof.dev` — serves `/frontend/*` only (live)    |
| Hosted MCP (production)     | <https://mcp.domainproof.dev/mcp> — serves `/mcp` only               |
| Docs (production)           | <https://domainproof.dev/docs> — served by the web app               |
| Demo (production)           | <https://domainproof.dev/demo> — served by the web app               |

|          | Local (`pnpm dev`)      | Local (`docker compose up`)   |
| -------- | ------------------------ | ------------------------------- |
| Web      | <http://localhost:3000>  | — (not in `compose.yaml` yet)  |
| API      | <http://localhost:3001>  | <http://localhost:3101>        |
| Postgres | `localhost:5432`         | `localhost:5432`               |

## Quickstart

Prerequisites: Node 22, pnpm via [corepack](https://pnpm.io/installation#using-corepack)
(pinned to 9.7.0 by `packageManager` in `package.json`), Docker (for a local
Postgres), and a [Clerk](https://clerk.com) application — see
[Clerk setup](#clerk-setup) below if you don't have one yet.

```bash
git clone https://github.com/iagodahlem/domainproof && cd domainproof
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
docker compose up -d db
pnpm --filter api db:migrate
pnpm dev
```

`pnpm dev` runs every app's `dev` task in parallel via Turborepo — web on
<http://localhost:3000>, api on <http://localhost:3001>. `apps/api/.env`
(`pnpm --filter api dev` loads it automatically via `node`'s
`--env-file-if-exists` flag — no shell exports needed, and nothing breaks
if the file doesn't exist) only strictly needs `DATABASE_URL`, which the
example file already fills in to match `compose.yaml`. `apps/web` calls
Clerk's `auth()` on the homepage itself, so most pages — including the
landing page — won't render without real Clerk keys in
`apps/web/.env.local`; fill those in before `pnpm dev` will show you
anything useful. To run just one app instead of both, use
`pnpm --filter api dev` / `pnpm --filter web dev`.

`apps/api/.env`'s Clerk vars and `apps/web/.env.local`'s Clerk keys must
come from the same Clerk instance, with `NEXT_PUBLIC_API_URL` pointed at
the api configured with that instance — locally that's normally one dev
instance for both.

| Var                                                                          | Required? | For                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                               | Yes       | Postgres connection string. The `.env.example` default matches `compose.yaml`'s `db` service.                                                                                                                                                                                                                                                                                            |
| `CLERK_JWKS_URL`, `CLERK_ISSUER`                                             | No*       | Session auth for the dashboard API. Unset means routes that need it (`/dashboard/*`) respond `500 auth_not_configured` instead of the app refusing to boot — but the dashboard plane (and Clerk sign-in) won't work at all until these are set. See [Clerk setup](#clerk-setup).                                                                                                       |
| `WEB_ORIGIN`                                                                 | No        | The dashboard web app's origin, for the dashboard plane's CORS policy — the only plane a browser calls directly. Unset allows any origin.                                                                                                                                                                                                                                                |
| `VERIFICATION_BASE_URL`                                                      | No        | Base URL (including the `/verify` path) the public API's `verificationUrl` and the Cloudflare one-click callback's redirect are built against. Unset defaults to `https://domainproof.dev/verify` when `NODE_ENV` is `production`, and to `http://localhost:3000/verify` in `development`/`test`; set explicitly for staging/preview to point at that environment's own web app instead. |
| `PUBLIC_API_HOST`, `DASHBOARD_API_HOST`, `FRONTEND_API_HOST`, `MCP_API_HOST` | No        | Production-only host restriction, one per plane plus the hosted MCP endpoint (see [API](#api) below). Unset means no restriction — local dev and tests reach every plane on one origin.                                                                                                                                                                                                  |
| `DOMAINPROOF_BASE_URL`                                                       | No        | Where the hosted MCP endpoint's per-request SDK client sends tool-call requests — this same service's own `/v1` plane. Unset defaults to the SDK's own production default (`https://api.domainproof.dev`) when `NODE_ENV` is `production`, and to `http://localhost:$PORT` in `development`/`test`; override explicitly for staging.                                                     |
| `PORT`                                                                       | No        | Defaults to `3001`.                                                                                                                                                                                                                                                                                                                                                                       |
| `RESEND_API_KEY`                                                             | No        | Enables the email notification subscribers. Unset means they're never registered — the app boots and every request still works, just without emails sent.                                                                                                                                                                                                                                |
| `EMAIL_FROM`                                                                 | No        | Defaults to `DomainProof <notifications@domainproof.dev>`.                                                                                                                                                                                                                                                                                                                                |
| `LOG_LEVEL`                                                                  | No        | Verbosity for the api's pino logger — one of `fatal`, `error`, `warn`, `info`, `debug`, `trace`. Defaults to `info`; `debug` additionally logs sanitized request/response payloads.                                                                                                                                                                                                       |
| `WEBHOOK_MAX_ATTEMPTS`                                                       | No        | Total delivery attempts (including the first) before a webhook delivery is marked `failed` for good. Defaults to `5`.                                                                                                                                                                                                                                                                    |
| `RECHECK_ENABLED`                                                            | No        | Defaults to `true`. Set to `false` to disable the background recheck scheduler (see [API](#api) below).                                                                                                                                                                                                                                                                                   |
| `RECHECK_INTERVAL_MS`                                                        | No        | Defaults to `60000` (1 minute). How often the recheck scheduler ticks.                                                                                                                                                                                                                                                                                                                    |
| `RECHECK_BATCH_SIZE`                                                         | No        | Defaults to `10`. How many domains each of a tick's two batches processes at most.                                                                                                                                                                                                                                                                                                        |
| `CLOUDFLARE_OAUTH_CLIENT_ID`, `CLOUDFLARE_OAUTH_CLIENT_SECRET`               | No        | Private OAuth client credentials for the Cloudflare one-click DNS setup flow (see [Cloudflare one-click DNS setup](#cloudflare-one-click-dns-setup) below). Both unset means the routes respond `404 not_configured` instead of the app refusing to boot.                                                                                                                                |
| `CLOUDFLARE_OAUTH_REDIRECT_URI`                                              | No        | Overrides the redirect URI the api sends Cloudflare during the one-click DNS setup flow, for staging/preview environments running under their own host. Unset defaults to the production frontend-API callback URL.                                                                                                                                                                       |

\* Optional for the api to boot; required for the dashboard plane and
Clerk sign-in to actually work — see [Clerk setup](#clerk-setup).

To wipe and rebuild the local database from scratch, run
`pnpm --filter api db:reset -- --yes` (refuses without `--yes` or
`DB_RESET_CONFIRM=1`, and always prints the host it's about to reset).

To seed a demo account, a named project, and its test/live API keys for
local testing, run `pnpm --filter api db:seed` (prints both keys once —
save them, they're not retrievable afterward). Refuses to reseed an
account that already exists, so run `db:reset` first if you want a fresh
demo.

### Run with Docker

`docker compose up` starts the API (on port 3101) and Postgres. `pnpm dev`
remains the primary dev loop — this is for testing the built API image
against a real Postgres, migrations included (the api runs them at boot).

### Web

`apps/web` (`pnpm --filter web dev`, default <http://localhost:3000>).
`apps/web/.env.local` (`apps/web/.env.example` has the full annotated list):

| Var                                                     | Required?   | For                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`                                   | Yes         | Dashboard API base URL. Local default matches `apps/api`'s default `PORT` (`http://localhost:3001`).                                                                                                                                                                                        |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Yes         | Clerk auth — must come from the same Clerk instance as `apps/api`'s `CLERK_JWKS_URL`/`CLERK_ISSUER` (see [Clerk setup](#clerk-setup)).                                                                                                                                                     |
| `NEXT_PUBLIC_FRONTEND_API_URL`                          | No          | Base URL of the Frontend API plane the hosted verification page (`/verify/[token]`) calls directly from the browser — see below. Defaults to `http://localhost:3001`; production is `https://frontend.api.domainproof.dev`.                                                                 |
| `DEMO_DOMAINPROOF_API_KEY`                              | For `/demo` | Server-only test-mode DomainProof API key the `/demo` (Sitegrade) app uses via `@domainproof/sdk`. See [Running the demo locally](#running-the-demo-locally).                                                                                                                              |
| `DEMO_DOMAINPROOF_BASE_URL`                             | No          | Overrides the SDK's production default for the `/demo` app. Unset already defaults to `http://localhost:3001` under `next dev` (`NODE_ENV=development`); set explicitly for staging/preview, where `NODE_ENV` is `production`.                                                              |

`apps/web` hosts the hosted verification page at `/verify/[token]` — the
unauthenticated, token-scoped page a domain owner lands on from a claim's
`verificationUrl`. It reads and polls the Frontend API plane directly from
the browser (see [Frontend API](#frontend-api) below), never through a
Next.js route handler, and has no auth context of its own.

### Clerk setup

The api and web app share one Clerk instance for local dev — you need a
Clerk application before either app is fully usable, and one configuration
step (step 4) that's easy to miss and currently undocumented anywhere else.

1. Create a free application at the [Clerk dashboard](https://dashboard.clerk.com).
   Any sign-in strategy works (Google, email/password, ...).
2. Copy the publishable and secret keys (**Configure → API Keys**) into
   `apps/web/.env.local`:

   ```txt
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```

3. From the same API Keys page, build the JWKS URL and issuer for the api
   and set them in `apps/api/.env`:

   ```txt
   CLERK_JWKS_URL=https://<your-instance-domain>/.well-known/jwks.json
   CLERK_ISSUER=https://<your-instance-domain>
   ```

   Both apps must point at the *same* Clerk instance — a session token
   minted by one instance fails verification against another's JWKS.

4. **Add the email claim to the session token.** Clerk's session token
   does not include the user's email address by default. In the Clerk
   dashboard, go to **Sessions → Customize session token** and add:

   ```json
   { "email": "{{user.primary_email_address}}" }
   ```

   Without this, the api's session verifier
   (`apps/api/src/infra/auth/clerk.ts`) never receives an email claim, and
   every account it bootstraps gets `email: null` — no welcome email, and
   nothing to backfill it from later (see `apps/api/src/modules/accounts/service.ts`).
   A comment in `clerk.ts` claims the session token carries an email claim
   by default; that was true for one specific dev instance at the time it
   was written, not a Clerk default — don't rely on it, add the claim
   explicitly.

Restart both dev servers after changing env files.

### Sandbox domains

Any domain ending in `.test` never touches real DNS — claim one to exercise
the full verification flow, including failure and recovery states, with
nothing to publish anywhere (`apps/api/src/infra/dns/sandbox.ts`). Requires
a test-mode key (`dp_test_...`); a live-mode key gets
`400 sandbox_requires_test_mode`.

| Domain                        | Behavior                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `verified.test`                | Correct record from the very first check — verifies immediately.                                                    |
| `pending-then-verified.test`   | `not_found` for 12 seconds after the claim, then the correct record appears.                                        |
| `wrong-value.test`             | Always returns a syntactically valid but incorrect record — reports `wrong_value` forever.                          |
| `nxdomain.test`                | Never resolves — reports `not_found` forever.                                                                        |
| `flaky.test`                   | Alternates every 30 seconds between unreachable and the correct record.                                              |
| `conflict.test`                | Resolves correctly, exactly like `verified.test` — claim it twice under the same mode to see `409 domain_already_claimed`. |

Append `+<anything>` to a journey's label (e.g. `verified+run1.test`) to get
an independent domain that scripts the same journey without colliding with
another claim — useful for parallel demos or test runs.

### Running the demo locally

The `/demo` app ("Sitegrade") consumes only the public SDK and the React
component — it's a working example of the integration paths above, not a
demo of anything internal-only.

1. Sign in to the dashboard (<http://localhost:3000>, once Clerk is set up)
   and create a project — this mints a `dp_test_...` and `dp_live_...` key
   pair, shown once.
2. Copy the test key into `apps/web/.env.local`:

   ```txt
   DEMO_DOMAINPROOF_API_KEY=dp_test_...
   ```

3. Restart `pnpm --filter web dev` (env files are only read at boot) and
   visit <http://localhost:3000/demo>.

Scanning a site (`POST /demo/api/scan`) works without the key; claiming and
checking a domain (`POST /demo/api/claim`, `GET /demo/api/status`) needs it.

## API

Base URL: `api.domainproof.dev`. Every non-2xx response is
`{ error: { code, message } }`.

The API has three authentication planes, split by path prefix (see
[ARCHITECTURE.md](./ARCHITECTURE.md#api-planes)). In production, each
plane is also confined to its own host — `api.domainproof.dev` serves
`/v1/*` only, `dashboard.api.domainproof.dev` serves `/dashboard/*`
only, `frontend.api.domainproof.dev` serves `/frontend/*` only — but locally
and in the Railway service domain all three stay reachable on one origin,
so the split below is what matters for local development:

- **Dashboard API** (`/dashboard/*`) — authenticated by the builder's login
  session (`Authorization: Bearer <session token>`). This is what the
  DomainProof dashboard calls on the signed-in builder's behalf; it's not
  meant to be called directly by integrations.
- **Public API** (`/v1/*`) — authenticated with a project API key
  (`Authorization: Bearer dp_test_...` / `dp_live_...`). This is the plane
  the SDK, MCP server, and direct integrations use for domain claiming and
  running the DNS check that verifies a claim; the dashboard exposes the
  same domain lifecycle under its own session-authenticated routes below.
- **Frontend API** (`/frontend/*`) — named after Clerk's FAPI: it serves
  the builder's _customers_ and DomainProof's own frontends, not the
  builder themselves. No session, no api key — each domain claim carries
  its own unguessable `frontendToken`, embedded directly in
  `verificationUrl`, that grants read access plus a rate-limited re-check
  on that one claim and nothing else. This is what the hosted verification
  page calls, and what a drop-in component calls after a component session
  (minted on `/v1`) hands it a domain claim of its own. See "Frontend API"
  below.

A fourth host, `mcp.domainproof.dev`, answers `/mcp` only — the hosted
[`@domainproof/mcp`](./packages/mcp) server (Streamable HTTP), the primary
way an AI agent uses DomainProof. It isn't a fourth authentication plane:
it authenticates nothing itself. The caller's `Authorization: Bearer
<key>` is forwarded as-is to a fresh `@domainproof/sdk` client for the
request, which calls back into this same service's own `/v1` plane over
HTTP — a missing/malformed header 401s at `/mcp` directly, but a
wrong/revoked key surfaces as a normal tool-call error from that `/v1`
round trip instead, same as any other SDK caller. See
[`packages/mcp`](./packages/mcp)'s README for tool docs and both
transports (hosted HTTP and local stdio/npx).

| Method | Path                                                                                   | Plane     | Description                                                                                                                         |
| ------ | -------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                                                              | none      | Liveness check; returns `{ status, version }`.                                                                                      |
| GET    | `/dashboard/projects`                                                                  | Dashboard | Lists the caller's projects (empty for a fresh account).                                                                            |
| POST   | `/dashboard/projects`                                                                  | Dashboard | Creates a named project, minting its test and live API keys in one transaction and returning both one-time key strings.             |
| PATCH  | `/dashboard/projects/:projectId`                                                       | Dashboard | Renames a project. The slug (and its verification records) never changes.                                                           |
| POST   | `/dashboard/projects/:projectId/keys`                                                  | Dashboard | Creates another API key for the given project.                                                                                      |
| GET    | `/dashboard/projects/:projectId/keys`                                                  | Dashboard | Lists the given project's API keys.                                                                                                 |
| POST   | `/dashboard/projects/:projectId/keys/:keyId/revoke`                                    | Dashboard | Revokes an API key.                                                                                                                 |
| POST   | `/dashboard/projects/:projectId/keys/:keyId/rotate`                                    | Dashboard | Revokes an API key and issues its replacement.                                                                                      |
| POST   | `/dashboard/projects/:projectId/domains`                                               | Dashboard | Claims a domain for the given project and an explicit `mode`, issuing a challenge. Accepts an optional `external_id`.               |
| GET    | `/dashboard/projects/:projectId/domains`                                               | Dashboard | Cursor-paginated list of the project's domains, newest first. Filterable by `external_id` and/or `mode`.                            |
| GET    | `/dashboard/projects/:projectId/domains/:domainId`                                     | Dashboard | Gets a domain and its current verification record instructions.                                                                     |
| POST   | `/dashboard/projects/:projectId/domains/:domainId/verify`                              | Dashboard | Runs the DNS check for a claim and returns the updated domain plus the check's outcome.                                             |
| POST   | `/dashboard/projects/:projectId/domains/:domainId/regenerate`                          | Dashboard | Issues a fresh challenge for a `pending` or `failed` domain, restarting verification.                                               |
| DELETE | `/dashboard/projects/:projectId/domains/:domainId`                                     | Dashboard | Releases a domain claim.                                                                                                            |
| GET    | `/dashboard/projects/:projectId/domains/:domainId/events`                              | Dashboard | Cursor-paginated timeline of events published for a domain.                                                                         |
| GET    | `/dashboard/projects/:projectId/events`                                                | Dashboard | Cursor-paginated events across all of the project's domains, newest first. Filterable by `mode`.                                    |
| POST   | `/dashboard/projects/:projectId/webhooks`                                              | Dashboard | Creates a webhook endpoint for the given project; returns the signing secret once.                                                  |
| GET    | `/dashboard/projects/:projectId/webhooks`                                              | Dashboard | Lists the given project's webhook endpoints.                                                                                        |
| DELETE | `/dashboard/projects/:projectId/webhooks/:endpointId`                                  | Dashboard | Deletes a webhook endpoint.                                                                                                         |
| POST   | `/dashboard/projects/:projectId/webhooks/:endpointId/disable`                          | Dashboard | Stops deliveries to an endpoint without deleting it.                                                                                |
| POST   | `/dashboard/projects/:projectId/webhooks/:endpointId/enable`                           | Dashboard | Resumes deliveries to a disabled endpoint.                                                                                          |
| GET    | `/dashboard/projects/:projectId/webhooks/:endpointId/deliveries`                       | Dashboard | Cursor-paginated delivery log for an endpoint, newest first.                                                                        |
| POST   | `/dashboard/projects/:projectId/webhooks/:endpointId/deliveries/:deliveryId/redeliver` | Dashboard | Fires a fresh delivery of a past delivery's event.                                                                                  |
| POST   | `/v1/domains`                                                                          | Public    | Claims a domain for the key's project/mode and issues a challenge. Accepts an optional `external_id`.                               |
| GET    | `/v1/domains`                                                                          | Public    | Cursor-paginated list of domains claimed by the key's project/mode. Filterable by `external_id` and/or `domain`.                    |
| GET    | `/v1/domains/:id`                                                                      | Public    | Gets a claimed domain and its current verification record(s).                                                                       |
| DELETE | `/v1/domains/:id`                                                                      | Public    | Releases a domain claim.                                                                                                            |
| POST   | `/v1/domains/:id/verify`                                                               | Public    | Runs the DNS check for a claim and returns the updated domain plus the check's outcome.                                             |
| POST   | `/v1/domains/:id/regenerate`                                                           | Public    | Issues a fresh challenge for a `pending` or `failed` domain, restarting verification.                                               |
| GET    | `/v1/domains/:id/events`                                                               | Public    | Cursor-paginated timeline of events published for a domain (claimed, checks, transitions).                                          |
| POST   | `/v1/component-sessions`                                                               | Public    | Mints a short-lived, single-use session token for a drop-in component to claim one domain.                                          |
| GET    | `/frontend/verifications/:token`                                                       | Frontend  | Reads a claim's status, record instructions, detected DNS provider, and last check outcome by its `frontendToken`.                  |
| POST   | `/frontend/verifications/:token/check`                                                 | Frontend  | Runs the DNS check for a claim (rate limited) and returns the same shape as the `GET` above.                                        |
| GET    | `/frontend/verifications/:token/events`                                                | Frontend  | Cursor-paginated timeline of events published for a domain, with no account/project ids in the payload.                             |
| GET    | `/frontend/verifications/:token/cloudflare/authorize`                                  | Frontend  | Redirects to Cloudflare's OAuth consent screen to set up the claim's DNS record automatically (see below).                          |
| GET    | `/frontend/cloudflare/callback`                                                        | Frontend  | The Cloudflare OAuth callback; redirects back to the hosted verification page with an outcome (see below).                          |
| POST   | `/frontend/component-sessions/:sessionToken/claim`                                     | Frontend  | Spends a component session to claim a domain (rate limited); returns the claim plus its own `frontendToken`.                        |
| GET    | `/v1/openapi.json`                                                                     | none      | This api's OpenAPI 3.1 document, generated from the same route schemas — covers the Public and Frontend planes only (see below).    |
| ALL    | `/mcp`                                                                                 | MCP       | The hosted MCP endpoint (Streamable HTTP, JSON-RPC) — not part of the OpenAPI document above; see [`packages/mcp`](./packages/mcp). |

This table is maintained by hand — any PR that adds or changes an endpoint
must update it. The Public and Frontend planes are also documented by the
generated OpenAPI document at `GET /v1/openapi.json` (unauthenticated,
served on every host); the session-authenticated Dashboard plane
deliberately isn't part of that document, which is why this table remains
the one place covering all three. See [ARCHITECTURE.md](./ARCHITECTURE.md)
for the layer map and dependency rules.

`POST /v1/domains/:id/verify` re-runs the check every time it's called
(safe to poll) and always returns a `check` object alongside the domain:

```json
{
  "domain": { "id": "...", "status": "pending", "records": ["..."] },
  "check": {
    "outcome": "not_found",
    "checkedAt": "2026-07-19T12:00:00.000Z",
    "explanation": "No record found yet. DNS changes usually take a few minutes to appear — we checked example.com's own nameservers to skip stale caches. Try verifying again shortly."
  }
}
```

`outcome` is one of `found` (verified), `wrong_value` (a record exists but
doesn't match — the response also carries `expected`/`detected`),
`not_found`, `unreachable`, or `expired` (a still-`pending` domain's
72-hour verification window closed before a correct record ever showed up
— claim it again for a fresh code). `not_found`, `unreachable`, and
`expired` all carry a plain-language `explanation` instead.

A domain's `verifiedAt` is "last confirmed good", not "first verified" — it
updates on every passing check (including a no-op recheck of an
already-verified domain), not just the first one.

Calling `POST /v1/domains/:id/verify` is optional — a background scheduler
(`apps/api/src/workers/`) re-checks every domain on its own, so
polling isn't required to eventually reflect a fixed record. It runs the
exact same check/transition/publish path as the endpoint above, on a
per-status cadence: a `pending` domain backs off 1m, 5m, 15m, 1h, then
every 6h; a `verified` domain gets a slow 24h continuous re-check; a
`temporarily_failed` domain (the 72h grace window after a `verified`
domain loses its record) is re-checked every 15m and expires to `failed`
if the window closes without recovering.

Claiming a `.test` sandbox domain (see [Sandbox domains](#sandbox-domains))
requires a test-mode key; a live-mode key gets
`400 sandbox_requires_test_mode`.

`POST /v1/domains` accepts an optional `external_id` — an opaque identifier
the claiming project attaches to correlate a domain with its own end user,
for the multi-tenant case where a builder brings a custom domain per
customer (e.g. a SaaS platform letting each of its customers connect
`shop.customer.com`). It's set only at claim time, returned on every domain
response (both planes) and on every event/webhook payload for that domain,
and carries no uniqueness constraint — the same `external_id` can own
several domains.

`GET /v1/domains` is cursor-paginated (`?limit=`/`?cursor=`, default 20,
max 100) and supports two combinable filters: `?external_id=` (every domain
claimed under that identifier) and `?domain=` (an exact match on the
claimed hostname — e.g. a middleware's "is acme.co verified for this
project?" check).

`GET /v1/domains/:id/events` returns a domain's full timeline, oldest
first — every `domain.claimed`/`domain.challenge_regenerated`/
`domain.check_passed`/`domain.check_failed`/`domain.verified`/
`domain.temporarily_failed`/`domain.failed`/`domain.dns_autoconfigured`
event published for it:

```json
{
  "events": [
    {
      "id": "...",
      "type": "domain.claimed",
      "mode": "test",
      "payload": { "...": "..." },
      "createdAt": "2026-07-19T12:00:00.000Z"
    }
  ],
  "nextCursor": "eyJpZCI6Ii4uLiJ9"
}
```

Paginated with `?limit=` (default 20, max 100) and `?cursor=`, the opaque
`nextCursor` from the previous page; `nextCursor` is `null` once there's
nothing left to fetch.

The dashboard's own `POST`/`GET /dashboard/projects/:projectId/domains`
share the same `modules/domains` use cases `/v1/domains` calls — claiming
accepts the same optional `external_id`, and the list accepts the same
`?external_id=` filter (no `?domain=` filter on this plane yet — that's a
dashboard UI addition for later), plus an optional `?mode=test|live` for
the dashboard's own test/live toggle, combinable with `?external_id=`.
The list spans both `test` and `live` claims for the project by default
(`mode` is a field on each row), newest first, cursor-paginated the same
way as `/v1/domains/:id/events` above (`?limit=`/`?cursor=`, default 20,
max 100). `:domainId` follows the same anti-enumeration 404 as `:projectId`
and `:keyId` elsewhere on this plane — a domain belonging to another
project reads as not found, not forbidden.

`GET /dashboard/projects/:projectId/events` accepts the same optional
`?mode=test|live` filter, narrowing the project-wide events table to one
mode; omitted, it returns both modes mixed, same as before this filter
existed.

### Frontend API

`/v1/domains`' `verificationUrl` embeds a domain claim's `frontendToken`: a
128-bit unguessable credential generated once at claim time, distinct from
the claim's own `id`. `/dashboard/.../domains` returns the same
`frontendToken` bare rather than a pre-built URL — the api has no way to
know which origin (local/preview/prod) the signed-in browser is on, so the
dashboard web app builds the `/verify/:token` link itself, against its own
origin. Either way, the token authorizes exactly three things on exactly
that one claim, with nothing else to authenticate — no session, no api key:

```json
{
  "domain": "example.com",
  "mode": "live",
  "status": "pending",
  "projectName": "Acme",
  "records": [
    {
      "label": "_acme-challenge.example.com",
      "type": "TXT",
      "value": "acme-verify=..."
    }
  ],
  "check": {
    "outcome": "not_found",
    "checkedAt": "2026-07-19T12:00:00.000Z"
  },
  "updatedAt": "2026-07-19T12:00:00.000Z"
}
```

`GET /frontend/verifications/:token` returns the shape above; `check` is
`null` until the first check ever runs, and otherwise carries the same
`outcome`/`expected`/`detected` material as `/v1/domains/:id/verify`'s
`check` object (see above) minus the API-consumer-facing `explanation`
copy. `POST /frontend/verifications/:token/check` runs the exact same
verify path as `/v1/domains/:id/verify` (bus events fire the same way, the
domain's status transitions the same way) and returns the identical
shape — the only difference from the public API's verify endpoint is how
the claim is resolved (by token, not by api key + id) and that it's rate
limited: at most one check every 15 seconds and 20 per hour, per token,
`429 rate_limited` beyond that. `GET /frontend/verifications/:token/events`
is a cursor-paginated timeline the same shape as the other planes'
(`?limit=`/`?cursor=`, default 20, max 100), except each event omits
`domainId`/`projectId`/`domain` from its payload — this plane never
returns an account id, project id, or key material, only what the hosted
page renders.

An unknown token, a released domain's now-defunct token, and any other
lookup miss all 404 identically (`{ "error": { "code": "not_found" } }`)
— there is no second factor to fail differently once the token itself
doesn't resolve.

#### Component sessions

For a builder embedding a drop-in component (rather than calling `/v1`
directly), the flow is one backend touchpoint and then a component that
talks to the Frontend API on its own:

1. The builder's backend mints a session with its own api key:
   `POST /v1/component-sessions` with an optional `{ "externalId": "..." }`
   (the builder's own id for whoever's about to claim a domain — a user id,
   an account id, whatever makes sense in their own data model) returns
   `{ "sessionToken": "...", "expiresAt": "..." }`. The token is unguessable
   (the same entropy as an api key secret or a `frontendToken`) and expires
   in an hour if never spent.
2. The backend hands `sessionToken` to its frontend component — never the
   api key itself.
3. The component calls
   `POST /frontend/component-sessions/:sessionToken/claim` with
   `{ "domain": "example.com" }`. This claims the domain through the exact
   same path `/v1/domains` uses (same validation, same conflict/sandbox
   rules, same `domain.claimed` event), with the project/mode and
   `externalId` carried over from the session, and returns the same shape
   `GET /frontend/verifications/:token` does, plus the new claim's own
   `frontendToken`:

   ```json
   {
     "domain": "example.com",
     "mode": "live",
     "status": "pending",
     "projectName": "Acme",
     "records": ["..."],
     "check": null,
     "updatedAt": "2026-07-19T12:00:00.000Z",
     "frontendToken": "..."
   }
   ```

4. The component switches to the normal Frontend API endpoints
   (`/frontend/verifications/:frontendToken`, `/check`, `/events`) from
   there — the session has done its one job.

A session is single-use: spending it (successfully or not) consumes it, so
a second claim attempt on the same token — concurrent or sequential —
never succeeds. An unknown, expired, or already-consumed session all 404
identically (`{ "error": { "code": "not_found" } }`), the same
anti-enumeration stance as a `frontendToken` lookup miss. The claim itself
is rate limited per session token (10 attempts per hour) — generous for a
component retrying after a mistyped domain, not tuned for a bot.

### Cloudflare one-click DNS setup

`GET /frontend/verifications/:token`'s `provider` field (`'cloudflare'`,
`'godaddy'`, `'vercel'`, `'route53'`, or `'unknown'`) is detected from the
claim domain's nameservers — `'unknown'` for every domain without a
detector match, including every `.test` sandbox domain (which has no real
DNS to inspect at all). The hosted page uses it to gate an "Add this record
for me" button next to the manual instructions (Cloudflare only) and to link
to a matching DNS setup guide (every detected provider, plus a generic
guide for `'unknown'`).

Clicking it starts a PKCE OAuth flow against a private Cloudflare OAuth
client (self-managed OAuth, authorizable only by the Cloudflare account
that created it — see setup below):

1. `GET /frontend/verifications/:token/cloudflare/authorize` redirects to
   Cloudflare's consent screen, with a PKCE `code_challenge` and a signed
   `state` binding the request to this one claim (the code verifier travels
   inside `state` itself — nothing is persisted server-side between this
   redirect and the callback).
2. The domain owner grants (or denies) Zone Read + DNS Edit access on
   Cloudflare.
3. Cloudflare redirects to `GET /frontend/cloudflare/callback`, which
   verifies `state`, exchanges the code for an access token, finds the zone
   matching the claim's domain, creates the exact TXT record the claim's
   manual instructions already show, publishes a `domain.dns_autoconfigured`
   event, and triggers the standard verify path — then redirects back to
   the hosted verification page (`?cloudflare=<outcome>`), where the
   existing status polling picks up the result.

`outcome` is one of `success`, `denied` (declined on Cloudflare's consent
screen), `no_matching_zone` (the authorizing account has no zone for the
domain), `record_create_failed`, `exchange_failed`, or `not_found` (the
claim was released mid-flow). A `state` that's missing, expired, or fails
signature verification has no safe redirect target and gets a plain
`400 invalid_request` instead of a redirect.

The Cloudflare access token is used once and discarded: it lives only in
the callback request's own local scope, is never persisted, and never
appears in a response, an event payload, or a log line. `domain.dns_autoconfigured`
fans out through the timeline and webhooks exactly like every other
`DomainEventMap` entry, always published ahead of the `domain.check_passed`/
`domain.verified` pair the triggered verify produces.

#### One-time Cloudflare setup

The private OAuth client itself is created once, by hand, in the Cloudflare
dashboard that owns the zones this flow should write to:

1. Log in to that Cloudflare account and go to **Manage Account → OAuth
   clients**.
2. Create a new client, left as **Private** (the default — authorizable
   only by this account; never switch it to Public, which starts an
   irreversible, ~2-day domain-ownership verification for a client URL this
   flow doesn't need).
3. Fill the form: **Client Name** `DomainProof`; **Response Type** `Code`;
   **Grant type** `Authorization Code`; **Token Authentication Method**
   `client_secret_post` (the exchange sends `client_secret` in the POST
   body — see `infra/cloudflare/oauth-client.ts`); **Client URL** is
   optional; skip every Advanced option.
4. Add BOTH **Redirect (Callback) URLs** — one client serves production and
   staging, same credentials on both services:
   `https://frontend.api.domainproof.dev/frontend/cloudflare/callback` and
   the staging api's Railway domain plus the same
   `/frontend/cloudflare/callback` path. These must match the runtime's
   redirect URI exactly, or Cloudflare rejects the exchange. Staging (and
   any preview environment) must also set `CLOUDFLARE_OAUTH_REDIRECT_URI`
   to its own registered URL — unset, every environment defaults to the
   production callback.
5. On the permissions screen, check exactly two boxes under **DNS &
   Zones**: **DNS → Edit** and **Zone → Read** (2/11 selected). Nothing
   else.
6. Cloudflare also offers a `cloudflare_oauth_client_publisher=...` DNS TXT
   record for "domain verification" at creation time — do **NOT** add it.
   That record is the first step of the public-client verification path
   (the irreversible one from step 2); the private client works fully
   without it.
7. Copy the generated **client ID** and **client secret** into
   `CLOUDFLARE_OAUTH_CLIENT_ID` / `CLOUDFLARE_OAUTH_CLIENT_SECRET` (see the
   env var table above) wherever the api runs.

### Webhooks

A project's webhook endpoints (`POST /dashboard/projects/:projectId/webhooks`)
subscribe to a non-empty subset of the project-scoped event types:
`domain.claimed`, `domain.challenge_regenerated`, `domain.check_passed`,
`domain.check_failed`, `domain.verified`, `domain.temporarily_failed`,
`domain.failed`, `domain.dns_autoconfigured` (every `DomainEventMap` entry
except `account.created`, which isn't scoped to a project). Creating an endpoint
returns its signing secret (`whsec_...`)
exactly once — every later response only shows a masked form
(`whsec_...ab12`). `:projectId` follows the same anti-enumeration 404 as
elsewhere on this plane — a project belonging to another account reads as
not found, not forbidden, and once resolved, so does an `:endpointId`/
`:deliveryId` belonging to a different project.

Each subscribed event is delivered as an HTTP `POST` with this JSON body:

```json
{
  "id": "5c3b8f2e-...",
  "type": "domain.verified",
  "created_at": "2026-07-19T12:00:00.000Z",
  "data": {
    "domainId": "...",
    "projectId": "...",
    "mode": "live",
    "domain": "example.com",
    "externalId": "customer_123"
  }
}
```

`data` is the event's own payload (see `shared/events.ts`'s
`DomainEventMap`) — it always carries `mode`, so a single endpoint
subscribed across both test and live keys can tell which is which.
`externalId` is `null` when the claim didn't set one — a stable field to
correlate a delivery back to the claiming project's own end user without a
separate lookup.

Every delivery carries three headers alongside `content-type:
application/json`:

| Header                          | Value                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| `domainproof-webhook-id`        | The delivery's id — stable across retries of the same delivery, so a receiver can dedupe. |
| `domainproof-webhook-timestamp` | Unix seconds at send time.                                                                |
| `domainproof-webhook-signature` | `sha256=<hex hmac>`, computed as below.                                                   |

To verify a delivery, recompute the signature over
`"<timestamp>.<raw body>"` with the endpoint's signing secret and compare
it to the header, in constant time:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify(secret, timestamp, rawBody, signatureHeader) {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex')
  const expected = `sha256=${digest}`
  const a = Buffer.from(expected)
  const b = Buffer.from(signatureHeader)
  return a.length === b.length && timingSafeEqual(a, b)
}
```

A failed delivery (a non-2xx response, a timeout, or a connection error)
retries with backoff — 1 min, 5 min, 30 min, then 2 hours — up to
`WEBHOOK_MAX_ATTEMPTS` total attempts (default 5), after which it's marked
`failed` for good. `GET
/dashboard/projects/:projectId/webhooks/:endpointId/deliveries` returns the
delivery log (newest first, cursor-paginated); `POST
.../deliveries/:deliveryId/redeliver` fires the same event again as a
fresh delivery (a new log entry, attempt 1) without touching the original.

Delivery is fire-and-forget from the api's perspective — publishing an
event (a domain claim, a verify call, ...) never waits on a webhook
endpoint's response, so a slow or unreachable integrator endpoint can't
slow down the request that triggered it. Retries are an in-process
`setTimeout` schedule, not a durable queue — a scheduled retry is lost if
the api process restarts before it fires. That's an acceptable tradeoff
for a demoable product; a real queue (SQS, pg-boss, ...) is the
production-grade answer, same tradeoff the event bus itself makes.

## Development

```bash
pnpm turbo run lint typecheck test build   # full pipeline, same as CI
pnpm --filter <pkg> dev                    # e.g. pnpm --filter web dev
pnpm --filter <pkg> test                   # e.g. pnpm --filter core test
pnpm format                                # prettier --write .
pnpm format:check                          # prettier --check . (what CI runs first)
```

pnpm workspaces + Turborepo — a task no-ops cleanly on any package that
doesn't define it, so `pnpm turbo run lint typecheck test build` is safe to
run from the repo root even though not every package defines every task.
`catalog:` entries in dependency lists (see `pnpm-workspace.yaml`) are
shared version pins resolved from the root `package.json`, not literal
versions.

[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs
`format:check`, migrates a fresh Postgres, then
`lint typecheck test build` — the same commands above, against the same
database setup used locally.

`apps/web`'s signup-flow end-to-end suite (Playwright,
`pnpm --filter web test:e2e`) isn't part of the turbo pipeline or CI — it
needs a live web + api stack plus its own throwaway Postgres. See
[`apps/web/e2e/README.md`](./apps/web/e2e/README.md) for the full recipe.

## Operations

Checking a deploy, adding a custom domain, rotating a credential, or
triaging a production incident — see
[`.claude/skills/infra-ops/SKILL.md`](./.claude/skills/infra-ops/SKILL.md)
for the runbook, and [`.env.example`](./.env.example) at the repo root for
every credential/config name the infra needs.
