# Rudzani Security Website

The static website is in `frontend/`. The student registration, login, and profile API is in `backend/`; it uses Express and SQLite, and stores passwords as bcrypt hashes.

## Run locally

Requires Node.js 20 or newer. From the project root:

```sh
cd backend
npm install
cp .env.example .env
```

Set `JWT_SECRET` in `.env` to a unique random value of at least 32 characters. To enable the configured admin account, set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 32 characters. Then run:

```sh
npm start
```

The API and frontend are served together at `http://localhost:3000` by default; the student portal is at `/profile.html` and the staff portal is at `/admin.html`. With VS Code Live Server on port `5500`, the pages are configured to call the API on port `3000`; `CORS_ORIGINS` must include the exact browser origin (`localhost:3000` for the integrated app or port `5500` for Live Server). The SQLite database is created at `backend/.data/students.sqlite`, and private certificate PDFs are stored in `backend/.data/certificates`; set `DATABASE_PATH` or `CERTIFICATES_PATH` to change them. Keep `.env`, the database, and certificate files private, and use persistent storage for them when deploying.

## Password reset

The student portal includes a password-reset request form and a one-time reset page. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and optionally `SMTP_USER`/`SMTP_PASSWORD` in `backend/.env`. Reset links expire after 30 minutes, are stored as hashes, can be used once, and invalidate existing student sessions after a successful reset.

Set `PUBLIC_BASE_URL` to the public HTTPS frontend/API origin used to build reset links. With VS Code Live Server on port `5500`, the pages are configured to call the API on port `3000`; `CORS_ORIGINS` must include the exact browser origin (`localhost:3000` for the integrated app or port `5500` for Live Server). The SQLite database is created at `backend/.data/students.sqlite`, and private certificate PDFs are stored in `backend/.data/certificates`; set `DATABASE_PATH` or `CERTIFICATES_PATH` to change them. Keep `.env`, the database, and certificate files private, and use persistent storage for them when deploying.

## Public website navigation

The public site's Home, Introduction, Services, Training, PSIRA Verification, Profile, and Contact tabs switch views without changing the page URL. The Profile tab contains company details and links to the separate student portal at `/profile.html`. Links within the public site that target one of these views switch tabs as well.

## Render backend deployment

The root `render.yaml` defines the `rudzani-security-api` web service. Connect this GitHub repository to Render as a Blueprint and apply the blueprint. It runs the Node API from `backend/`, generates `JWT_SECRET`, and configures the production Vercel origin in `CORS_ORIGINS`. The frontend's `api-config.js` points the production site to `https://rudzani-security-api.onrender.com`.

After deploying, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the Render service environment to enable staff sign-in. Use new unique production credentials; do not copy local credentials into Render, source code, or Git.

This deployment uses Render's free service with local SQLite and certificate-file storage. Free-service local storage is ephemeral: student accounts and uploaded certificates can be erased when the service restarts, redeploys, or sleeps. Do not use this setup for real student records or certificates. Use persistent database and file storage before production.

## Endpoints

API errors return a JSON response with an `error` message. Invalid input, expired sessions, missing API routes, oversized uploads, and server failures use appropriate HTTP status codes.

- `GET /api/health` — health check
- `POST /api/auth/register` — create an account; requires `fullName`, `email`, `phone`, `course`, and a password of 12-72 characters (maximum 72 UTF-8 bytes)
- `POST /api/auth/login` — authenticate with `email` and `password`
- `POST /api/admin/auth/login` — authenticate the admin configured in `.env`
- `GET /api/admin/students` — list student profiles; requires an admin bearer token
- `GET /api/students/me` — get the authenticated student's profile
- `PATCH /api/students/me` — update `fullName`, `phone`, and/or `course`
- `GET /api/students/me/certificates` — list the authenticated student's certificates
- `GET /api/students/me/certificates/:certificateId/download` — download one of their certificates
- `POST /api/admin/students/:studentId/certificates` — admin-only PDF upload for a student; send `Authorization: Bearer <admin-token>` and multipart field `certificate`

Registration and login return a short-lived bearer token. Send it on profile requests as `Authorization: Bearer <token>`. A phone or course can be cleared by sending an empty string.

Example registration:

```sh
curl -X POST http://localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"fullName":"Example Student","email":"student@example.com","password":"a-long-unique-password","phone":"065 123 4567","course":"Grade EDC"}'
```

Student and admin login return short-lived bearer tokens. Keep tokens out of URLs and never expose the JWT secret or admin password to browser code. For production, serve the website and API over HTTPS and configure the hosting platform with a strong `JWT_SECRET` and persistent SQLite storage.

The admin account is configured through `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the ignored `backend/.env` file. Uploads are limited to valid PDF files up to 10 MB. The student download endpoint checks ownership and does not expose certificate files as public static assets.

Example admin upload:

```sh
curl -X POST http://localhost:3000/api/admin/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"YOUR_ADMIN_PASSWORD"}'

curl -X POST http://localhost:3000/api/admin/students/STUDENT_ID/certificates \
  -H 'Authorization: Bearer ADMIN_TOKEN' \
  -F 'certificate=@/path/to/certificate.pdf'
```
