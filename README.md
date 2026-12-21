# CLINZY API — v1.0 foundation

Backend starter for CLINZY TELECOM / CLINZY NUMBERS. It is provider-neutral and deliberately does not invent or generate real telephone numbers.

## Requirements
- Node.js 20+
- A Firebase project with Authentication enabled and Firestore created
- A Firebase service account for server-side Admin SDK access

## Setup
1. Copy `.env.example` to `.env` and fill in the Firebase project ID, admin UID, and a long random webhook secret.
2. Install dependencies: `npm install`
3. Configure `GOOGLE_APPLICATION_CREDENTIALS` to point to a Firebase service-account JSON file stored securely outside this repository.
4. Run locally: `npm run dev`
5. Check `GET /health`.

Never commit `.env`, service-account JSON, provider credentials, or production secrets.

## Authentication
Protected endpoints expect `Authorization: Bearer <Firebase ID token>`. The token must be issued by the Firebase Authentication project configured for this API.

## Current endpoints
- `GET /health`
- `GET /v1/countries` (authenticated; reads enabled `countries` documents)
- `GET /v1/numbers/available?country=US` (authenticated; demo inventory only)
- `POST /v1/numbers/claim` `{ "numberId": "..." }` (authenticated; transactional assignment)
- `GET /v1/numbers/my` (authenticated)
- `GET /v1/numbers/:id/messages` (authenticated; owner-only)
- `POST /v1/numbers/:id/release` (authenticated; demo release only)
- `POST /v1/numbers/admin/inventory` (authenticated admin only; creates demo inventory)
- `POST /v1/webhooks/sms/:provider` (generic signed webhook scaffold; not yet compatible with a specific provider)

## Firestore collections
`countries`, `numbers`, `assignments`, `sms_messages`, `provider_events`.

## Important production work still required
- Add strict Firestore rules for client access; do not allow clients to write number ownership, assignments, messages, provider events, or roles.
- Set admin custom claims through a trusted administrative process; do not let users set their own `admin` claim.
- Add rate limiting, request logging, monitoring, retention controls, abuse prevention, and automated tests.
- Implement each provider adapter from that provider's current official documentation, including its exact webhook signature verification and idempotency requirements.
- The generic webhook signature in this starter is a placeholder, not a claim of compatibility with any provider.
- Implement provider-backed provisioning and release as backend operations, with transaction/outbox handling to avoid inconsistent provider and database state.
- Confirm the provider permits your intended resale / multi-user business model and that number use complies with local law and platform rules.
- Add billing only after recurring number carrying costs and customer terms are understood. A one-time customer payment cannot guarantee lifetime number availability if upstream carriers charge ongoing fees or withdraw numbers.

## Demo data
Only create test records with `isDemo: true`. Do not insert invented numbers into live inventory or present demo inventory as real telephone service.
