# Chat Backend: Node.js + TypeScript + PostgreSQL + Firestore

Backend only (no frontend). **PostgreSQL** (via Prisma) holds users, chats and memberships. **Firebase Firestore** holds messages, read receipts and last-seen pointers.

## Features
- **Core (6 APIs):** create/get 1:1 chat, send message, get messages (cursor pagination), mark read (idempotent), update last seen (never moves backwards), list user chats (latest-message preview, pagination).
- **Bonus:** group chats (create, rename, add/remove/leave members, ADMIN/MEMBER roles) and message edit / soft-delete.
- Zod validation, centralized error handling, authorization on every chat operation, strict TypeScript, 73 automated tests.

## Quick start (local)
Prerequisites: Node.js 20+, PostgreSQL 14+, and either a Firebase project or Java 11+ for the Firestore emulator.

```bash
npm install
cp .env.example .env                 # set DATABASE_URL and the Firebase option you use (see below)
npm run prisma:deploy                # create tables
npm run seed                         # demo users: user_alice, user_bob, user_carol

# terminal 1 (only if you use the emulator instead of a real Firebase project)
npx firebase-tools emulators:start --only firestore --project demo-chat

# terminal 2
npm run build && npm start           # http://localhost:3000   (or `npm run dev` for watch mode)
```
Then import `postman_collection.json` into Postman and run the requests in order. Identity in development is the `x-user-id` header (see *Authentication*).

## Project structure
```
src/
  config/        env (Zod-validated), database (Prisma), firebase (Admin SDK)
  middleware/    auth, validate, error
  modules/       users | chats | messages | receipts   (routes -> controller -> service -> repository/store)
  utils/         AppError, asyncHandler, cursor, serializers, ...
  app.ts         composition root (dependency injection)    server.ts   entry point
prisma/          schema.prisma + migrations
tests/           API tests with in-memory fakes + repository tests
firestore.rules  firestore.indexes.json  postman_collection.json
```

## Architecture

```
Route -> validate (Zod) -> auth -> Controller -> Service (business rules) -> Repository / Store
                                                                       ├─ Prisma  -> PostgreSQL
                                                                       └─ Admin SDK -> Firestore
```

- **Controllers** only translate HTTP <-> service calls. **Services** hold all rules (membership, authorization, "can't mark own message", "last-seen never goes backwards"). **Repositories/stores** are the only code that talks to a database; each is an interface with a real implementation, so tests inject in-memory fakes (`src/app.ts` is the composition root).
- **Why two databases:** relational data (who is in which chat, uniqueness constraints) benefits from PostgreSQL integrity. High-volume, append-only messages and receipts fit Firestore.
- **Chat list ordering:** sorting chats by latest activity needs one sortable field. `Chat.lastActivityAt` in PostgreSQL is updated after each send, so the list is a single indexed keyset query. Previews are then read from Firestore for just the page's chats. If that update fails after the Firestore write, the message is still saved and only list ordering is stale (the failure is logged).

### Key design decisions
| Concern | Solution |
|---|---|
| One 1:1 chat per pair, order-independent, race-safe | `Chat.directKey` = the two ids sorted and joined (`a:b`), **UNIQUE**. Create is a single nested write (chat + 2 members, atomic). On a unique violation (concurrent request) the repository returns the winner's chat. |
| No duplicate memberships | `UNIQUE(chatId, userId)` |
| Message pagination | Cursor = message id. Newest page first, returned chronologically; `limit+1` fetch gives `hasMore` without counting. Uses the automatic `createdAt` index, so no composite index is needed. |
| Exact ordering | Each message has an `orderKey` (`seconds.nanos:id`), so sub-millisecond ties neither get skipped nor reordered. |
| Idempotent read receipt | Firestore transaction: create only if absent; the first `readAt` is kept. |
| Last-seen never backwards | Firestore transaction compares `orderKey` of the new vs. current message; stale requests return the current pointer with `updated:false`. |

## Authentication (important)

The task provides no login system, so **ids in request bodies are never trusted as identity**.

- `src/middleware/auth.middleware.ts` defines an `AuthProvider` interface. Middleware sets `req.auth = { userId }` and 401s otherwise.
- Every operation checks that `senderId` / `userId` / path `:userId` **equals `req.auth.userId`** (403 otherwise), then checks chat membership.
- Shipped provider: `DevHeaderAuthProvider` reads an `x-user-id` header. **This is not authentication**: anyone can impersonate anyone. It exists for Postman/dev, and `env.ts` refuses to boot in production with it. `POST /users` is likewise only mounted outside production.
- **Connecting JWT / Firebase Auth:** implement `authenticate(req)`: read `Authorization: Bearer <token>`, verify it (`jsonwebtoken.verify(...)` or `getAuth().verifyIdToken(...)`), and return `{ userId: claims.sub }` (map to your `User.id`). Pass it in `src/server.ts` as `authProvider`. Nothing else changes.

## Tech stack
Node.js 20+ (tested on 22), TypeScript (strict, `noUncheckedIndexedAccess`), Express 5, Prisma 7 (+ `@prisma/adapter-pg`), PostgreSQL, firebase-admin, Zod 4, helmet, Vitest + Supertest. (No bcrypt: there is no password/registration flow.)

## Setup

```bash
npm install                      # also runs `prisma generate`
cp .env.example .env             # then fill it in
```

### PostgreSQL
```bash
createdb chat_db                 # or any method; then set DATABASE_URL in .env
npm run prisma:deploy            # applies prisma/migrations (use `npm run prisma:migrate` in dev when changing the schema)
npm run seed                     # optional: user_alice, user_bob, user_carol
```

### Firebase / Firestore
1. [Firebase console](https://console.firebase.google.com) -> create a project -> **Build -> Firestore Database -> Create database** (Native mode).
2. **Project settings -> Service accounts -> Generate new private key.** Save the JSON **outside the repo** (it is git-ignored anyway).
3. Either set `FIREBASE_SERVICE_ACCOUNT_PATH=/abs/path/key.json`, or copy `project_id` / `client_email` / `private_key` into `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY`.
4. Deploy the deny-all client rules and (empty) index file: `firebase deploy --only firestore:rules,firestore:indexes`. All access is via the Admin SDK, which bypasses rules.
5. *No credentials?* Use the emulator (needs Java): `npx firebase-tools emulators:start --only firestore --project demo-chat` (default port 8080; pass a `firebase.json` to change it), then set `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` and `FIREBASE_PROJECT_ID=demo-chat`.

### Environment variables
| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `PORT` | no | default 3000 |
| `NODE_ENV` | no | `development` / `test` / `production` |
| `FIREBASE_SERVICE_ACCOUNT_PATH` **or** `FIREBASE_PROJECT_ID`+`FIREBASE_CLIENT_EMAIL`+`FIREBASE_PRIVATE_KEY` **or** `FIRESTORE_EMULATOR_HOST`+`FIREBASE_PROJECT_ID` | one set required | startup fails with a clear message otherwise |
| `AUTH_MODE` | no | only `dev-header` exists; rejected in production |

### Run
```bash
npm run dev          # tsx watch (if it hangs on a very busy machine, use the build below)
npm run build && npm start
npm run typecheck
```

### Tests
```bash
npm test             # 73 tests; PostgreSQL and Firestore replaced by in-memory fakes
```
Unit/API tests cover chat creation/dedup/concurrency, sending, ordering, pagination, receipts, last-seen, group management, edit/delete, authorization and error mapping, using fakes that enforce the same contracts. `tests/chat.repository.test.ts` checks the Prisma race-handling path with a mocked client.

**Integration against real services** (not automated here): run `prisma migrate deploy`, start the Firestore emulator, `npm run dev`, then use the Postman collection or curl below. For automated integration tests, build the app with `createApp({...})` using `PrismaChatRepository`/`FirestoreMessageStore` and Supertest against a disposable database and the emulator.

## API

All routes except `/health` and `POST /users` require authentication (dev: `-H 'x-user-id: user_alice'`). Success bodies have `"success": true`; errors have `"success": false, "error": {code, message, details?}`.

### 1. `POST /chat/create`
```bash
curl -X POST localhost:3000/chat/create -H 'content-type: application/json' -H 'x-user-id: user_alice' \
  -d '{"userAId":"user_alice","userBId":"user_bob"}'
```
`201` when created, `200` when it already existed:
```json
{ "success": true, "chatId": "clx...", "message": "Chat created or retrieved successfully", "created": true }
```

### 2. `POST /chat/:chatId/message/send`
```bash
curl -X POST localhost:3000/chat/$CHAT/message/send -H 'content-type: application/json' -H 'x-user-id: user_alice' \
  -d '{"senderId":"user_alice","text":"Hello!"}'
```
```json
{ "success": true, "message": { "id": "7Hq...", "chatId": "clx...", "senderId": "user_alice", "text": "Hello!",
  "createdAt": "2026-01-01T10:00:00.123Z", "updatedAt": "2026-01-01T10:00:00.123Z", "deletedAt": null } }
```
Text is trimmed, control characters removed, 1-4000 chars. Output escaping is the client's responsibility.

### 3. `GET /chat/:chatId/messages?limit=50&cursor=<id>`
`limit` 1-100 (default 50). No cursor = the **latest** page, in chronological order. Pass `nextCursor` as `cursor` to load older messages.
```json
{ "success": true, "messages": [ { "id": "...", "text": "..." } ], "nextCursor": "7Hq...", "hasMore": true }
```

### 4. `POST /chat/:chatId/message/:messageId/read`: body `{ "userId": "user_bob" }`
```json
{ "success": true, "receipt": { "chatId": "...", "messageId": "...", "userId": "user_bob", "readAt": "2026-01-01T10:00:05.000Z" } }
```
Idempotent. A sender marking their own message gets `400`.

### 5. `POST /chat/:chatId/lastseen`: body `{ "userId": "user_bob", "messageId": "..." }`
```json
{ "success": true, "updated": true, "lastSeen": { "chatId": "...", "userId": "user_bob", "lastSeenMessageId": "...", "lastSeenAt": "..." } }
```
If the message is older than the stored pointer: `200`, `"updated": false`, the existing pointer is returned.

### 6. `GET /user/:userId/chats?limit=20&cursor=...`
```json
{ "success": true, "hasMore": false, "nextCursor": null, "chats": [ {
  "id": "clx...", "type": "ONE_TO_ONE", "memberIds": ["user_alice","user_bob"],
  "createdAt": "...", "updatedAt": "...", "lastActivityAt": "...",
  "latestMessage": { "id": "...", "senderId": "user_alice", "text": "Hello!", "createdAt": "..." } } ] }
```
Sorted by latest activity, newest first; `latestMessage` is `null` for empty chats.

### Extra
`GET /health`; `POST /users` (dev only) `{ "id"?, "name", "email" }`.

### Errors
| Status | `error.code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | bad body/params/query, empty/oversized text, same-user chat, own-message read, malformed JSON |
| 400 | `INVALID_CURSOR` | cursor not found in this chat / undecodable |
| 401 | `UNAUTHORIZED` | no/invalid credentials |
| 403 | `NOT_A_MEMBER` / `FORBIDDEN` | not in chat / acting as someone else |
| 404 | `USER_NOT_FOUND` `CHAT_NOT_FOUND` `MESSAGE_NOT_FOUND` `NOT_FOUND` | missing resource or route |
| 409 | `DUPLICATE` | unique constraint violation (e.g. user email) |
| 413 | `PAYLOAD_TOO_LARGE` | body > 16 KB |
| 503 | `DATABASE_UNAVAILABLE` / `FIREBASE_UNAVAILABLE` | PostgreSQL / Firestore unreachable (retryable) |
| 500 | `INTERNAL_ERROR` | anything else; details are logged, never returned |

```json
{ "success": false, "error": { "code": "NOT_A_MEMBER", "message": "You are not a member of this chat" } }
```

## Bonus APIs (group chats, edit/delete)

All require auth like the core APIs. Errors use the same format.

| Endpoint | Who | Notes |
|---|---|---|
| `POST /chat/group` `{ "name", "memberIds": [...] }` | any user | Creator is added automatically as **ADMIN**. Needs >= 1 other existing user, max 100 members. `201` |
| `GET /chat/:chatId` | members | Chat details with `members: [{userId, role}]` (works for 1:1 too) |
| `PATCH /chat/:chatId` `{ "name" }` | group admin | Rename |
| `POST /chat/:chatId/members` `{ "userIds": [...] }` | group admin | Existing members are skipped (idempotent) |
| `DELETE /chat/:chatId/members/:userId` | admin removes anyone; any member removes self (leave) | If the last admin leaves, the longest-standing member is promoted. The last remaining member cannot leave. Removed users lose access immediately. |
| `PATCH /chat/:chatId/message/:messageId` `{ "text" }` | original sender only | Updates `text` and `updatedAt`; response has `"edited": true`. Deleted messages return `409 MESSAGE_DELETED`. |
| `DELETE /chat/:chatId/message/:messageId` | sender, or a group admin (moderation) | **Soft delete**: sets `deletedAt` and wipes the stored text. The message stays in the timeline as a tombstone (`"text": null`) so ordering, cursors, receipts and last-seen keep working. Idempotent. |

Group-specific errors: `400 NOT_A_GROUP` (management on a 1:1 chat), `403 NOT_ADMIN`, `409 MESSAGE_DELETED`.
Schema additions (migration `20260102000000_group_chats`): `Chat.name`, `ChatMember.role` (`ADMIN`/`MEMBER`).

## Postman
Import `postman_collection.json`. Run `npm run seed`, then run requests **1 -> 6** in order (then the **BONUS** folder, B1 -> B8): requests 1 and 2 save `chatId` / `messageId` into collection variables. Requests 4 and 5 deliberately send `x-user-id: {{otherUserId}}` (the receiver). Edit the `userId` / `otherUserId` variables to change identities.

## Firestore structure
```
chats/{chatId}/messages/{messageId}                    senderId, text, createdAt*, updatedAt*, deletedAt|null
chats/{chatId}/messages/{messageId}/readReceipts/{uid} userId, readAt*
chats/{chatId}/lastSeen/{uid}                          userId, lastSeenMessageId, lastSeenAt*
(* = server timestamp)
```

## Known limitations / future work
- **No real authentication yet** (see above): the largest gap before production.
- `npm test` uses fakes only. All six APIs were additionally verified manually end to end against real PostgreSQL 16 and the Firestore emulator. Not yet tested against a production Firebase project.
- `lastActivityAt` is updated outside a cross-database transaction (eventual consistency, logged on failure).
- Messages from members who later leave remain in the group history.
- Not implemented: rate limiting, per-message read-receipt aggregation in the message list, realtime delivery (Firestore listeners / websockets), promoting/demoting admins explicitly, and an edit history. Edited-message history is not kept.
- Concurrent removal of two admins at the same moment could leave a group briefly without an admin (very unlikely; next admin action by any admin is blocked until fixed manually).
