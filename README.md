# uChat

[![CI](https://github.com/hulous/uChat/actions/workflows/ci.yml/badge.svg)](https://github.com/hulous/uChat/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

uChat is a real-time chat application with direct conversations and chat rooms.
It combines an Angular single-page application, a Spring Boot REST and STOMP
API, and PostgreSQL persistence.

The project is an intentionally small, full-stack implementation for exploring
authentication, room authorization, real-time messaging, persistence, and
cross-service testing. It is not presented as a security-audited or
production-hardened platform.

## Table of contents

- [Project status](#project-status)
- [Key features](#key-features)
- [Screenshots](#screenshots)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Engineering decisions](#engineering-decisions)
- [Data model](#data-model)
- [API documentation](#api-documentation)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Testing](#testing)
- [CI/CD](#cicd)
- [Security considerations](#security-considerations)
- [Project structure](#project-structure)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Author](#author)

## Project status

uChat is an actively developed portfolio project. Its primary implemented flows are account management, direct chat history and delivery, public/private rooms, room membership and moderation, contact management, and browser-level real-time testing.

Current maturity:

- Core backend and frontend flows are implemented.
- Database schema changes are managed by Liquibase.
- Backend and frontend unit/integration suites pass in local Docker validation.
- The full Playwright suite passed in a local Docker Compose environment.
- No formal security audit, load test, or production benchmark has been run.
- The implementation currently assumes a single application instance.

Known limitations are documented below and in [Security considerations](#security-considerations).

## Key features

### Accounts and access

- Registration and login with validated request payloads.
- Stateless JWT authentication for REST and STOMP connections.
- Current-user retrieval and profile updates.
- Login and registration rate limiting by source IP.
- STOMP connection authentication with a bearer token.

### Direct conversations

- Paginated direct-message history.
- Live message delivery over SockJS and STOMP.
- Message content, sender, UUID, and timestamp mapping.
- Direct and room message kinds in one send contract.

### Chat rooms

- Public and private room creation.
- Join and leave workflows.
- Owner-managed invitations and member lists.
- Public/private visibility changes.
- Temporary member bans and room closure.
- Real-time ban and closure notifications through user queues.

### Frontend

- Angular route guarding and JWT HTTP interceptor.
- English and French translations.
- Account, chat, room, and contact screens.
- STOMP reconnection handling and active-target subscriptions.

## Screenshots

The repository includes a current application screenshot:

![uChat chat interface](docs/assets/screenshot_uchat.png)

Additional room and account screen captures have not yet been added.

## Technology stack

| Area | Technology | Evidence or role |
| --- | --- | --- |
| Backend | Java 24, Spring Boot 4.2.0 | REST API, security, JPA, WebSocket/STOMP, Actuator |
| API | Spring MVC, Bean Validation, springdoc OpenAPI | Request validation and generated API documentation |
| Persistence | PostgreSQL 16, Spring Data JPA, Hibernate, Liquibase | Relational storage and forward-only schema migration |
| Authentication | Spring Security, JJWT 0.13.0 | Stateless JWT validation and authorization |
| Mapping | MapStruct 1.6.3, Lombok 1.18.48 | DTO/entity mapping and reduced entity boilerplate |
| Frontend | Angular 22.3.0, TypeScript 6.0.3, RxJS 7.8 | SPA, reactive HTTP/STOMP integration |
| Realtime | SockJS 1.6.1, STOMP/RxStomp | Browser transport and application subscriptions |
| Frontend tests | Vitest 5.1.2, V8 coverage | Component and service unit tests |
| E2E | Playwright 1.65.1 | Multi-browser-context authentication and realtime flows |
| Local runtime | Docker Compose, GNU Make | PostgreSQL, backend, frontend, and E2E services |
| CI | GitHub Actions | Backend verification, frontend checks, and Playwright |

The exact dependency declarations are in [backend/pom.xml](backend/pom.xml)
and [frontend/package.json](frontend/package.json).

## Architecture

```mermaid
flowchart LR
    Browser[Angular SPA]
    Browser -->|HTTP REST| Backend
    Browser -->|SockJS / STOMP| Backend

    subgraph Docker Compose
        Backend[Spring Boot API]
        Database[(PostgreSQL)]
        Frontend[Angular dev server]
        Frontend -->|proxies /api and /ws| Backend
        Backend -->|JPA / JDBC| Database
    end
```

The backend is a modular Spring application rather than a distributed microservice system:

- REST controllers translate HTTP requests into application operations.
- Services implement authentication, room authorization, messaging, and user behavior.
- JPA repositories isolate persistence queries.
- Liquibase owns schema evolution; Hibernate DDL generation is disabled.
- MapStruct maps persistence entities to API DTOs.
- The inbound STOMP channel interceptor validates connections and room subscriptions.
- `SimpMessagingTemplate` publishes persisted or moderation events to STOMP topics and private queues.

For the runtime topology and deployment boundaries, see [Architecture guide](docs/architecture.md).

## Engineering decisions

### Stateless JWT authentication

REST requests and STOMP connections use the same signed JWT. The backend does not maintain server-side sessions, and the frontend sends the token in the `Authorization` header or STOMP `CONNECT` frame.

The trade-off is operational simplicity and horizontal statelessness for REST requests. It does not provide immediate server-side revocation; logout removes the browser token and the token remains valid until expiry.

### Liquibase-managed PostgreSQL schema

Hibernate uses `ddl-auto: none`; Liquibase is the source of truth for schema creation and changes. The changelog includes foreign keys, a room-ban unique constraint, and message-history indexes for conversation and room queries.

This is more explicit and auditable than runtime entity-based schema generation, but it requires disciplined forward-only change sets in shared environments.

### Room and message domain boundaries

Room membership and moderation rules live in `ChatRoomService`. Message sending delegates room membership checks to that service, and room history explicitly requires current membership. `@Transactional` is used for operations that combine entity mutations and persistence, particularly room moderation.

This keeps authorization close to the room aggregate rather than scattering it across controllers.

### Indexed paginated history

History reads are paginated by Spring Data. Liquibase creates composite indexes on `(conversation_id, sent_at, id)` and `(room_id, sent_at, id)`, supporting descending history queries and stable ordering through the message ID tie-breaker.

The project has not measured index or query performance under load.

### Fixed-window in-process rate limiting

Authentication and STOMP-send abuse are constrained with fixed-window counters:

- Login: 10 attempts per minute per IP.
- Registration: 5 attempts per minute per IP.
- STOMP sends: 30 messages per minute per authenticated identity.

The implementation is in-memory and therefore instance-local. It is suitable for a small deployment but will not enforce a global limit across replicas.

### In-memory STOMP broker

Spring's simple broker is used for low operational complexity. It allows one backend instance to route topic and user-queue events in memory. A broker relay or external broker is required before horizontal scaling.

## Data model

```mermaid
erDiagram
    users ||--o{ chat_message : sends
    users ||--o{ chat_room : owns
    users }o--o{ chat_room_member : belongs_to
    chat_room ||--o{ chat_room_member : has
    chat_room ||--o{ chat_message : contains
    users }o--o{ user_contact : relates
    chat_room ||--o{ chat_room_ban : has
    users ||--o{ chat_room_ban : is_banned
```

Important entities:

- `users` stores account name, normalized email, and encoded password.
- `chat_room` stores owner, name, visibility, and creation time.
- `chat_room_member` is a composite room/user membership table.
- `chat_room_ban` has a unique room/user pair and an expiration time.
- `chat_message` supports direct messages and room messages. Room messages set `room_id`; direct messages use `conversation_id` and leave `room_id` null.
- `user_contact` is a bidirectional model represented through JPA's contact join table.

The schema is defined in [db.changelog-master.yaml](backend/src/main/resources/db/changelog/db.changelog-master.yaml).

## API documentation

Unless marked public, REST endpoints require:

```http
Authorization: Bearer <jwt>
```

### Authentication

| Method | Path | Authentication | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Create a user |
| `POST` | `/api/auth/login` | Public | Issue a JWT |
| `GET` | `/api/auth/me` | Bearer token | Get the current user |
| `PUT` | `/api/auth/me` | Bearer token | Update profile |

Representative login request:

```http
POST /api/auth/login
Content-Type: application/json

{"email":"engineer@example.com","password":"example-password"}
```

```json
{
  "token": "<jwt>",
  "expiresIn": 3600000
}
```

### Users and contacts

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/user/{id}` | Fetch a user |
| `GET` | `/api/user/contacts` | List contacts |
| `POST` | `/api/user/contacts` | Add a contact by email |
| `POST` | `/api/user/contacts/{id}` | Add a contact by ID |
| `DELETE` | `/api/user/contacts/{id}` | Remove a contact |

### Chat rooms

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/rooms` | List rooms available to the current user |
| `GET` | `/api/rooms/public` | List public rooms |
| `POST` | `/api/rooms` | Create a room |
| `POST` | `/api/rooms/{roomId}/join` | Join a room |
| `DELETE` | `/api/rooms/{roomId}/membership` | Leave a room |
| `GET` | `/api/rooms/{roomId}/members` | List members |
| `POST` | `/api/rooms/{roomId}/members` | Invite a member by email |
| `PUT` | `/api/rooms/{roomId}/visibility` | Change room visibility |
| `DELETE` | `/api/rooms/{roomId}` | Close a room |
| `POST` | `/api/rooms/{roomId}/bans` | Ban a member |

Ban payload example:

```json
{"userId":42,"durationHours":24}
```

### Paginated history

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/conversations/{conversationId}/messages` | Direct conversation history |
| `GET` | `/api/conversations/rooms/{roomId}/messages` | Room history |

Both endpoints accept `page` (default `0`) and `size` (default `30`, maximum `100`). A successful response uses `PagedResponse`:

```json
{
  "content": [],
  "page": 0,
  "size": 30,
  "totalPages": 0,
  "totalElements": 0,
  "first": true,
  "last": true
}
```

When the backend runs with the `dev` profile, its generated contract is available at:

- Swagger UI: `http://localhost:8050/swagger-ui/index.html`
- OpenAPI JSON: `http://localhost:8050/v3/api-docs`

### STOMP/WebSocket contract

The SockJS endpoint is `/ws`. The STOMP connection sends:

```text
Authorization: Bearer <jwt>
```

Publish a message to `/app/chat.send`:

```json
{
  "conversationId": "conversation-or-room-id",
  "kind": "conversation",
  "content": "Hello"
}
```

Use `"kind":"room"` for room messages. Relevant subscriptions are:

- `/topic/conversations/{conversationId}`
- `/topic/rooms/{roomId}`
- `/user/queue/room-bans`
- `/user/queue/room-closed`

## Getting started

### Prerequisites

- Docker Engine with the Compose plugin
- GNU Make

The standard workflow does not require local Java, Maven, Node.js, PostgreSQL, or Playwright installations.

### Configure and run

```bash
cp backend/.env.sample.properties .env
make run
```

Replace all placeholder secrets in `.env` before use outside disposable local development. Open:

- Frontend: `http://localhost:4250`
- Backend: `http://localhost:8050`
- PostgreSQL host port: `localhost:5532`

Useful lifecycle commands:

```bash
make upd    # Build-independent detached start
make ps     # Service status
make logs   # Combined logs
make down   # Stop services and preserve the database volume
make clean  # Delete the local database volume and build artifacts
```

`make clean` deletes local data. Use `make down` for a non-destructive stop.

## Configuration

Compose reads the root `.env` file. The repository provides [backend/.env.sample.properties](backend/.env.sample.properties) as the local template.

| Variable | Required | Local purpose |
| --- | --- | --- |
| `POSTGRES_DB` | Yes | PostgreSQL database name |
| `POSTGRES_HOST` | Yes | Backend database host |
| `POSTGRES_PORT` | Yes | Backend database port |
| `POSTGRES_USER` | Yes | Database role |
| `POSTGRES_PASSWORD` | Yes | Database password |
| `POSTGRES_SSLMODE` | No; local default is `disable` | PostgreSQL TLS mode |
| `JWT_SECRET_TOKEN` | Yes | Base64-compatible JWT signing key |
| `MAIN_APP_PORT` | Yes | Backend listen port |
| `FRONTEND_URL` | Yes | Allowed browser origin |
| `BACKEND_URL` | Yes | Frontend proxy upstream |
| `APPSIGNAL_PUSH_API_KEY` | No | Optional telemetry integration |

The backend rejects startup when required Spring placeholders are unavailable. It applies Liquibase migrations automatically. PostgreSQL creates the database only during initial volume initialization, so changing `POSTGRES_DB` with an existing volume does not create a second database.

Never commit `.env` or real deployment secrets. For production use, PostgreSQL TLS should be server-authenticated and secret values should come from an external secret store.

## Testing

### Verified locally

The following commands were run during the repository audit:

| Check | Result |
| --- | --- |
| `make test-back` | 116 backend tests passed |
| `make test-front` | 81 frontend tests passed across 10 test files |
| `make test-e2e` | 7 Playwright tests passed |
| Frontend coverage | 91.55% statements, 82.89% branches, 92.24% functions, 92.09% lines |

Additional quality commands:

```bash
make lint-back
make lint-front
make test-e2e-smoke
make test-e2e-realtime
```

Backend tests cover configuration, security filters, STOMP authentication, controllers, services, repositories, DTO validation, WebSocket behavior, and room authorization. Frontend tests cover authentication, HTTP interception, routing guards, chat, rooms, contacts, account, and presentation components. Playwright verifies authentication, room creation/navigation, and real-time delivery.

Coverage gaps remain: no repository-wide backend coverage threshold is enforced, there is no visible load/performance suite, and no database migration rollback test is present.

## CI/CD

[CI workflow](.github/workflows/ci.yml) runs on pushes and pull requests to `main` or `master`, plus manual dispatch.

Jobs:

1. `build-backend`: Temurin JDK 24, Maven `verify`.
2. `build-frontend`: Node 22, `npm ci`, Vitest, Angular build, ESLint, and Prettier.
3. `e2e`: depends on both build jobs, validates environment variables, starts Compose, and runs smoke plus real-time Playwright suites.

E2E dependencies and secrets are supplied through GitHub variables/secrets.
Failure artifacts include Playwright results and Compose service logs.

There is no deployment workflow or release automation in this repository.

## Security considerations

Implemented controls include:

- BCrypt password encoding by the Spring `PasswordEncoder`.
- Stateless bearer JWT validation for REST and STOMP.
- STOMP room-subscription checks in the inbound channel interceptor.
- Owner-only room management and member ban checks.
- Bean Validation and a centralized exception response handler.
- Login/registration IP limits and STOMP per-user send limits.
- Local and test JWT values are separated through environment configuration.
- The security policy is documented in [SECURITY.md](SECURITY.md).

Known gaps:

- Direct-conversation REST history and `/topic/conversations/{conversationId}` subscriptions do not demonstrate participant membership in the current code. A direct conversation identifier should be treated as authorization-sensitive until participant membership is modeled and enforced.
- JWTs are stored in browser `localStorage`, which exposes them to JavaScript on the origin. The trade-off is documented, but a CSP and XSS-hardening strategy are not complete application controls.
- Fixed-window rate limits and the STOMP broker are process-local.
- No CSRF protection is expected to protect state-changing REST calls because authentication is bearer-based and session-free.
- Swagger is public only under the `dev` Spring profile.
- Actuator exposure is limited to health by the Spring configuration visible in this repository.

No penetration test or third-party security audit has been performed.

## Project structure

```text
backend/
  src/main/java/com/uchat/api/   REST, STOMP, security, services, JPA
  src/main/resources/            Application config and Liquibase changelog
  src/test/java/                 Backend unit and integration tests
frontend/
  src/app/                       Angular routes, pages, services, components
  src/assets/i18n/               English and French translations
e2e/
  tests/                         Playwright browser scenarios
docs/
  assets/                        Screenshots and documentation media
.github/workflows/               CI and dependency automation
compose.yml                     Local service topology
Makefile                        Docker-based development and validation targets
```

## Roadmap

The following are recommended implementation work, not existing features:

1. Model direct-conversation participants and authorize history, send, and subscription operations.
2. Replace in-memory rate limiting and the Spring simple broker with instance-independent limits and a relay/broker before scaling out.
3. Add server-side refresh/revocation or short-lived access tokens with refresh token handling and explicit threat-model review.
4. Add database constraint/index review for high-volume message and membership operations.
5. Publish backend coverage metrics and enforce a documented coverage threshold.
6. Add migration forward/rollback validation against PostgreSQL.
7. Add a deployment workflow, immutable image build, SBOM/signing, and release process before production use.
8. Add more room moderation and contact edge-case tests.

## Contributing

The supported workflow uses Docker, Compose, and Make:

```bash
cp backend/.env.sample.properties .env
make run
make test
make lint-back
make lint-front
make test-e2e
```

Before opening a pull request:

- Keep the change focused and explain observable behavior changes.
- Add or update tests for corrected or newly introduced behavior.
- Run relevant unit, build, lint, formatting, and E2E checks.
- Update API and configuration documentation when contracts change.
- Do not commit `.env`, credentials, build output, or dependency directories.
- Follow the guidelines in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

This project is licensed under the [MIT License](LICENSE).

## Author

**Fabien Bénariac** — Senior Backend Engineer.

- GitHub: [github.com/hulous](https://github.com/hulous)
- Codeberg: [codeberg.org/hulous](https://codeberg.org/hulous)
