import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const migration = new URL("../db/001_workshop.sql", import.meta.url);
const hash = (token) => createHash("sha256").update(token).digest("hex");

async function waitForWriters(connection, expected) {
  const deadline = Date.now() + 10_000;
  while (true) {
    const { rows } = await connection.query(`
      SELECT count(*)::integer AS waiters FROM pg_locks
      WHERE relation = 'workshop_private.registrations'::regclass
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND mode = 'ShareRowExclusiveLock' AND NOT granted
    `);
    if (rows[0].waiters === expected) return;
    assert.ok(Date.now() < deadline, "expected writers to reach the database lock");
    await delay(20);
  }
}

test("workshop reservations on PostgreSQL", async (t) => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "Set TEST_DATABASE_URL to a PostgreSQL connection with CREATEDB");
  const database = "workshop_test_" + randomUUID().replaceAll("-", "");
  const testUrl = new URL(adminUrl);
  testUrl.pathname = "/" + database;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query("CREATE DATABASE " + database);
    const pool = new pg.Pool({ connectionString: testUrl.toString() });
    try {
      await pool.query(await readFile(migration, "utf8"));
      const action = async (name, visitor = null) => {
        const { rows } = await pool.query("SELECT public.workshop_action($1, $2) AS result", [
          name, visitor === null ? null : hash(visitor),
        ]);
        return rows[0].result;
      };

      await t.test("starts empty and restricts direct RPC access", async () => {
        assert.deepEqual(await action("status"), {
          capacity: 3, confirmed: 0, waiting: 0, registration: null,
        });
        const { rows } = await pool.query(`
          SELECT EXISTS (
              SELECT FROM pg_proc, LATERAL aclexplode(proacl) AS acl
              WHERE oid = 'public.workshop_action(text,text)'::regprocedure
                  AND grantee = 0 AND privilege_type = 'EXECUTE'
          ) AS public_execute
        `);
        assert.equal(rows[0].public_execute, false);
        const grants = await pool.query(`
          SELECT rolname, has_function_privilege(rolname, 'public.workshop_action(text,text)', 'EXECUTE') AS allowed
          FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
        `);
        for (const { rolname, allowed } of grants.rows) assert.equal(allowed, rolname === "service_role");
        for (const [name, digest] of [["reserve", null], ["cancel", null], ["status", "invalid"], ["unknown", null]]) {
          await assert.rejects(pool.query("SELECT public.workshop_action($1, $2)", [name, digest]), { code: "22023" });
        }
      });

      await t.test("simultaneous last-seat requests, FIFO promotion, and retries", async () => {
        await action("reserve", "first");
        await action("reserve", "second");
        const contenders = ["third", "fourth"];

        // Hold both writers at the database lock so the race is reproducible.
        const gate = await pool.connect();
        let race;
        try {
          await gate.query("BEGIN");
          await gate.query("LOCK TABLE workshop_private.registrations IN SHARE ROW EXCLUSIVE MODE");
          race = Promise.allSettled(contenders.map((visitor) => action("reserve", visitor)));
          await waitForWriters(gate, 2);
          assert.equal((await action("status")).confirmed, 2);
        } finally {
          await gate.query("ROLLBACK");
          gate.release();
        }
        const outcomes = (await race).map((result) => {
          if (result.status === "rejected") throw result.reason;
          return result.value;
        });
        assert.deepEqual(outcomes.map((result) => result.registration.status).sort(), ["confirmed", "waitlisted"]);
        const queued = contenders[outcomes.findIndex((result) => result.registration.status === "waitlisted")];
        assert.deepEqual((await action("reserve", queued)).registration, { status: "waitlisted", position: 1 });
        const duplicates = await Promise.all([action("reserve", "fifth"), action("reserve", "fifth")]);
        for (const result of duplicates) assert.deepEqual(result.registration, { status: "waitlisted", position: 2 });
        assert.deepEqual(await action("status"), { capacity: 3, confirmed: 3, waiting: 2, registration: null });

        const firstCancel = await action("cancel", "first");
        assert.deepEqual(await action("cancel", "first"), firstCancel);
        assert.deepEqual(firstCancel, { capacity: 3, confirmed: 3, waiting: 1, registration: null });
        assert.deepEqual((await action("status", queued)).registration, { status: "confirmed", position: null });
        assert.deepEqual((await action("status", "fifth")).registration, { status: "waitlisted", position: 1 });

        assert.deepEqual((await action("reserve", "first")).registration, { status: "waitlisted", position: 2 });
        await action("cancel", "fifth");
        assert.deepEqual((await action("status", "first")).registration, { status: "waitlisted", position: 1 });
        await action("cancel", "second");
        assert.deepEqual((await action("status", "first")).registration, { status: "confirmed", position: null });
        assert.equal((await action("status")).waiting, 0);
      });

      await t.test("holds seats and waitlist spots for 30 minutes from the original signup", async () => {
        await pool.query("TRUNCATE workshop_private.registrations");
        const { rows: [start] } = await pool.query("SELECT clock_timestamp() AS time");
        for (const visitor of ["A", "B", "C", "D", "E", "F"]) await action("reserve", visitor);
        const { rows: [end] } = await pool.query("SELECT clock_timestamp() AS time");
        const { rows: deadlines } = await pool.query("SELECT expires_at FROM workshop_private.registrations");
        for (const { expires_at } of deadlines) {
          const joined = expires_at.valueOf() - 30 * 60 * 1000;
          assert.ok(joined >= start.time.valueOf() && joined <= end.time.valueOf());
        }

        // Advance the fixture to a moment just before one waitlisted spot expires.
        const { rows: [beforeRetry] } = await pool.query(`
          UPDATE workshop_private.registrations SET expires_at = clock_timestamp() + interval '2 minutes'
          WHERE token_hash = $1 RETURNING expires_at
        `, [hash("E")]);
        assert.deepEqual((await action("reserve", "E")).registration, { status: "waitlisted", position: 2 });
        const { rows: [afterRetry] } = await pool.query(
          "SELECT expires_at FROM workshop_private.registrations WHERE token_hash = $1", [hash("E")]
        );
        assert.equal(afterRetry.expires_at.valueOf(), beforeRetry.expires_at.valueOf());

        // Abandon a confirmed seat and a waitlisted spot without sending a cancellation.
        await pool.query(`
          UPDATE workshop_private.registrations SET expires_at = clock_timestamp() - interval '1 second'
          WHERE token_hash IN ($1, $2)
        `, [hash("B"), hash("E")]);
        assert.deepEqual(await action("status", "B"), { capacity: 3, confirmed: 3, waiting: 1, registration: null });
        assert.equal((await action("status", "E")).registration, null);
        assert.deepEqual((await action("status", "D")).registration, { status: "confirmed", position: null });
        assert.deepEqual((await action("status", "F")).registration, { status: "waitlisted", position: 1 });
        assert.deepEqual((await action("reserve", "E")).registration, { status: "waitlisted", position: 2 });
        // A write also prunes unrelated expired visitors.
        const orphan = await pool.query("SELECT 1 FROM workshop_private.registrations WHERE token_hash = $1", [hash("B")]);
        assert.equal(orphan.rowCount, 0);
        assert.deepEqual((await action("reserve", "B")).registration, { status: "waitlisted", position: 3 });
      });

      await t.test("evaluates expiration after acquiring the writer lock", async () => {
        await pool.query("TRUNCATE workshop_private.registrations");
        for (const visitor of ["first", "second", "third", "fourth"]) await action("reserve", visitor);
        const gate = await pool.connect();
        let retry;
        try {
          await gate.query("BEGIN");
          await gate.query("LOCK TABLE workshop_private.registrations IN SHARE ROW EXCLUSIVE MODE");
          retry = action("reserve", "first");
          await waitForWriters(gate, 1);
          await gate.query(
            "UPDATE workshop_private.registrations SET expires_at = clock_timestamp() WHERE token_hash = $1", [hash("first")]
          );
          await gate.query("COMMIT");
        } catch (cause) {
          await gate.query("ROLLBACK");
          throw cause;
        } finally {
          gate.release();
        }
        assert.deepEqual((await retry).registration, { status: "waitlisted", position: 1 });
        assert.deepEqual((await action("status", "fourth")).registration, { status: "confirmed", position: null });
      });
    } finally {
      await pool.end();
      // database is generated above and never taken from the connection URL.
      await admin.query("DROP DATABASE " + database);
    }
  } finally {
    await admin.end();
  }
});
