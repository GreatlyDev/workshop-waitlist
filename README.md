# Benchwork

[Open the workshop on Vercel](https://workshop-waitlist-eta.vercel.app/)

Benchwork is a public demo of a three-seat workshop. Open the page and reserve a seat. Once all three seats are taken, the next visitor joins the waitlist. Cancel a confirmed reservation and the first person waiting gets the seat.

The workshop is fictional. An HTTP-only cookie identifies the browser that signed up. You can cancel from that browser. Seats and waitlist entries expire 30 minutes after signup, so abandoned reservations free themselves. There are no names, email addresses, or accounts.

## How the waitlist works

Next.js serves the page and the registration API. PostgreSQL stores a hash of each visitor's random cookie token and assigns a queue number. The first three rows in queue order hold the seats. Removing a row moves everyone behind it up one place.

The database serializes writes before assigning queue numbers. Two requests for the last seat cannot both claim it. A unique constraint makes retrying a signup safe and preserves the original expiry. The page refreshes availability every 30 seconds while visible and when the visitor returns to the tab.

## Run locally

Use Node.js 24 and Docker Compose.

1. Copy `.env.example` to `.env.local`.
2. Run `docker compose up -d --wait`. PostgreSQL applies the schema when it starts with a fresh volume.
3. Run `npm ci` and `npm run dev`.
4. Open [localhost:3000](http://localhost:3000). Use separate browser profiles to try the waitlist.

## Verify a release

`npm run build` checks the TypeScript code and builds the app for production. To test the queue against the local Docker database, set `TEST_DATABASE_URL` to the local connection string from `.env.example` and run `npm run test:db`. Use a development database account with permission to create a database. The tests create an isolated database, run the migration and remove the test database on completion.

GitHub Actions runs the tests on PostgreSQL 17 and builds the app on every push and pull request. The last-seat test holds two concurrent requests at the database lock before releasing them. Other checks cover cancellation, retrying requests, moving up the waitlist, and rejoining at the back.

## Deploy on Vercel

Apply `db/001_workshop.sql` once to a dedicated PostgreSQL database. Give the runtime database role permission to execute `public.workshop_action(text, text)`. Set `DATABASE_URL` as a sensitive production environment variable in Vercel and deploy the Next.js project. For preview deployments that accept registrations, configure a separate database.

A healthy `GET /api/workshop` returns HTTP 200 and the current counts. To check a release, reserve a seat in a fresh browser session, refresh, then cancel. Clearing cookies loses access to that browser's reservation.
