# Code0 Activity 3 — Backend API Architecture, Authentication and Security Analysis

## Task

Analyze the Redrive backend API architecture, authentication, authorization, request validation, error handling, security configuration, and frontend-backend communication.

The objective was to understand how the Express application organizes its routes, authenticates users, validates requests, protects sensitive information, and communicates errors to the frontend.

## Prompt used

I am preparing the Redrive project for a Software Developer Intern technical assessment.

Analyze the backend API architecture, authentication, authorization, request validation, and error handling in this project.

Inspect the relevant files under `server/src`, especially:

- API route definitions
- Authentication middleware
- Validation middleware or schemas
- Error-handling middleware
- Relevant controller or module files

Explain:

1. How the Express server organizes and registers its API routes.
2. How user login and authentication work.
3. How JWT tokens or sessions are used, if implemented.
4. How protected routes verify user authentication.
5. How request validation is performed.
6. How errors and invalid requests are handled and returned to clients.
7. How the backend handles security-sensitive information such as passwords, tokens, and signing secrets.
8. How the frontend communicates with the backend APIs, wherever supported by the inspected code.

For every finding, mention the exact file, middleware, route, or function.

Explain the architecture in beginner-friendly language and distinguish authentication from authorization.

Do not assume a security feature exists unless the source code supports it. Clearly identify anything that cannot be confirmed from the inspected files.

This is a read-only analysis task. Do not modify, create, or delete any files. Do not change the source code.

## How Code0 helped

Code0 analyzed the backend architecture and identified the main components responsible for API routing, authentication, validation, security, and error handling.

Important files identified included:

- `server/src/app.js`
- `server/src/modules/routes.js`
- `server/src/middleware/auth.js`
- `server/src/lib/validate.js`
- `server/src/lib/errors.js`
- `server/src/lib/asyncRoute.js`
- `server/src/config/env.js`
- `server/src/models/index.js`

Code0 also identified the frontend API helper in `client/src/api.js`.

It explained how Express middleware, JWT authentication, Zod validation, and centralized error handling work together.

## Independent verification

I independently inspected the relevant source files and verified the following findings.

### 1. Express application architecture

File: `server/src/app.js`

Verified that the application is created using the `createApp()` function.

Important middleware and routes:

- `helmet()` adds HTTP security headers.
- `pinoHttp()` provides HTTP request logging.
- Request IDs are generated using `randomUUID()` when an incoming request ID is unavailable.
- `/healthz` provides a health-check endpoint.
- `/in` mounts the webhook ingestion router using `express.raw()` with a 256 KB body limit.
- `/api` mounts the management API using `express.json()` with a 1 MB limit and `cookieParser()`.

Verified that the application supports an `ingestOnly` mode. In this mode, the management API is not mounted, allowing a separate application instance to expose webhook ingestion and health-check functionality without exposing the dashboard management API.

In production, the application also serves the built React frontend from `client/dist`.

### 2. User authentication and login

File: `server/src/modules/routes.js`

Verified the login endpoint:

`POST /auth/login`

The login process:

1. Validates the submitted email and password.
2. Finds the user using the email address.
3. Explicitly selects the hidden `passwordHash` field using `.select('+passwordHash')`.
4. Compares the submitted password against the stored hash using `bcrypt.compare()`.
5. Returns an authentication error if the credentials are invalid.
6. Calls `setSessionCookie()` after successful authentication.

Verified that login attempts are rate-limited to five attempts within a 15-minute window, except when running in test mode.

The logout endpoint is:

`POST /auth/logout`

It clears the session cookie using `clearSessionCookie()`.

### 3. Password hashing and storage

File: `server/src/scripts/seed.js`

Verified that the initial owner account is created using:

`bcrypt.hash(env.OWNER_PASSWORD, 12)`

The password is hashed before being stored in the `passwordHash` field.

File: `server/src/models/index.js`

Verified that `passwordHash` is required and configured with `select: false`, preventing it from being included in ordinary Mongoose query results.

### 4. JWT authentication and session cookies

File: `server/src/middleware/auth.js`

Verified that Redrive uses JWT-based authentication stored in an HTTP cookie rather than a traditional server-side session.

The `setSessionCookie()` function:

- Creates a JWT using `jwt.sign()`.
- Stores the user ID in the `sub` claim.
- Uses `env.JWT_SECRET` for signing.
- Sets the token expiration to one day.
- Stores the token in the `redrive_session` cookie.

Cookie security settings include:

- `httpOnly: true`
- `sameSite: 'strict'`
- `secure` enabled in production
- `maxAge` of 24 hours
- `path: '/'`

The `requireAuth()` middleware reads the cookie, verifies the JWT using `jwt.verify()`, and assigns the authenticated user ID to `req.userId`.

Missing or invalid tokens result in HTTP 401.

### 5. Protected API routes and authorization

File: `server/src/modules/routes.js`

Verified that the login and logout routes are registered before the global authentication middleware.

The `/auth/me` endpoint has its own `requireAuth` middleware.

The following middleware registration protects the routes registered after it:

`router.use(requireAuth)`

These include management endpoints for sources, destinations, events, deliveries, statistics, system information, and the event stream.

The `/stream` endpoint also contains an explicit session-cookie presence check. Because it is registered after `router.use(requireAuth)`, it is additionally protected by JWT verification.

Authentication verifies the identity of a user. Authorization determines which operations that authenticated user is permitted to perform.

No role-based permission system or separate user-role checks were identified in the inspected route implementation. The routes primarily apply shared authentication protection.

### 6. Request validation

File: `server/src/lib/validate.js`

Verified that Redrive uses Zod schemas for request validation.

The `validate()` middleware:

- Accepts a schema and request location.
- Uses `schema.safeParse()` to validate the incoming data.
- Creates an `AppError` with HTTP 400 and code `VALIDATION_FAILED` when validation fails.
- Returns field paths and validation messages in the error details.
- Stores validated query parameters in `req.validatedQuery`.
- Replaces the corresponding request property with validated data for other request locations.

File: `server/src/modules/routes.js`

Verified examples of Zod validation:

- `loginInput`
- `sourceInput`
- `destinationInput`
- `pagingInput`
- `simulateInput`

These schemas enforce requirements such as valid email addresses, string lengths, allowed enum values, valid URLs, numeric ranges, and required fields.

The backend also uses `objectId()` to validate MongoDB ObjectId formats before querying resources.

### 7. Centralized error handling

Files:

- `server/src/lib/errors.js`
- `server/src/lib/asyncRoute.js`
- `server/src/app.js`

Verified that `AppError` is a custom error class containing:

- HTTP status
- Application error code
- Human-readable message
- Optional error details

Verified that `asyncRoute()` wraps asynchronous route handlers and forwards rejected promises to Express using `.catch(next)`.

The centralized error handler in `app.js` converts errors into a consistent JSON response containing:

- `error.code`
- `error.message`
- `error.details`
- `error.requestId`

It handles validation errors, invalid JSON, invalid MongoDB identifiers, duplicate-key conflicts, oversized request bodies, and unexpected server errors.

Unexpected internal errors return a generic message rather than exposing the underlying error message to the client.

### 8. Environment configuration and secret management

File: `server/src/config/env.js`

Verified that environment variables are loaded from the root `.env` file and validated using Zod.

Important settings include:

- `JWT_SECRET`
- `OWNER_EMAIL`
- `OWNER_PASSWORD`
- `MONGODB_URI`
- `ALLOW_PRIVATE_DESTINATIONS`
- `GITHUB_TOKEN`
- `NGROK_AUTHTOKEN`

The JWT secret must contain at least 32 characters, and the configured owner password must contain at least 12 characters.

The `ALLOW_PRIVATE_DESTINATIONS` setting defaults to `false`.

File: `server/src/models/index.js`

Verified that sensitive fields such as `passwordHash`, source verification secrets, destination signing secrets, and source tokens use `select: false` where defined.

File: `server/src/modules/routes.js`

Verified that `publicSource()` removes the verification secret and source token field from the returned object, while exposing the ingestion URL for source setup.

Verified that `publicDestination()` removes the signing secret from ordinary destination responses. The destination creation endpoint explicitly returns the signing secret as part of its setup response.

### 9. Frontend-backend communication

File: `client/src/api.js`

Verified that the React frontend uses a reusable `api()` function based on the browser's `fetch()` API.

Important behavior:

- Uses `credentials: 'include'` to include authentication cookies with requests.
- Automatically sets the JSON content type when appropriate.
- Converts JavaScript object request bodies into JSON strings.
- Handles HTTP 204 responses.
- Converts unsuccessful responses into `ApiError` objects.
- Extracts error status, code, details, and request ID.
- Extracts the `data` property from successful API responses.
- Defines reusable query keys for application data.

This provides a centralized way for frontend components to communicate with the backend.

## Findings and corrections

Independent inspection confirmed the main findings from Code0's analysis.

The following details were particularly important:

1. Login and logout are registered before the global `requireAuth` middleware.
2. All management routes registered after `router.use(requireAuth)` require JWT authentication.
3. The `/stream` endpoint is also protected by the global authentication middleware, in addition to its explicit cookie-presence check.
4. Password hashing is independently confirmed in `server/src/scripts/seed.js` using bcrypt with a cost factor of 12.
5. The backend uses Zod validation and a centralized `AppError` mechanism.
6. The frontend includes authentication cookies through `credentials: 'include'`.
7. Source ingestion URLs and destination signing secrets are returned during their respective setup operations, so they should not be described as never being exposed.
8. No role-based authorization mechanism was identified in the inspected route implementation.

## Outcome

Code0 provided a useful explanation of the Redrive backend API architecture, authentication, request validation, security configuration, and error handling.

Independent source-code inspection confirmed how Express routes are registered, how JWT authentication works, how passwords are hashed, how requests are validated using Zod, how errors are forwarded and formatted, and how the React frontend communicates with the backend.

This activity improved my understanding of middleware-based backend architecture, authentication versus authorization, API security, and frontend-backend integration.

No source-code modifications were made during this activity.

## Evidence

- Code0 API architecture analysis response: retained in the development conversation.
- Independent source inspection:
  - `server/src/app.js`
  - `server/src/modules/routes.js`
  - `server/src/middleware/auth.js`
  - `server/src/lib/validate.js`
  - `server/src/lib/errors.js`
  - `server/src/lib/asyncRoute.js`
  - `server/src/config/env.js`
  - `server/src/scripts/seed.js`
  - `server/src/models/index.js`
  - `client/src/api.js`
- Verified frontend API communication using `fetch()` and `credentials: 'include'`.
- No source-code modifications were made during this activity.