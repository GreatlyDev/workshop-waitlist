import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { Pool } from "pg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Action = "status" | "reserve" | "cancel";
const cookieName = "workshop_visitor";
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
let pool: Pool | undefined;

function database() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error("Database configuration missing");
    const url = new URL(process.env.DATABASE_URL);
    if (url.hostname.endsWith(".pooler.supabase.com") && !url.searchParams.has("sslrootcert")) {
      url.searchParams.set("sslmode", "verify-full");
      url.searchParams.set("sslrootcert", path.join(process.cwd(), "db", "supabase-prod-ca.crt"));
    }
    pool = new Pool({
      connectionString: url.toString(),
      max: 2,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 15000,
      query_timeout: 8000,
    });
    pool.on("error", () => console.error("Workshop database connection closed unexpectedly"));
  }
  return pool;
}

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: privateHeaders });
}

async function handle(request: NextRequest, action: Action) {
  const token = request.cookies.get(cookieName)?.value;
  const knownVisitor = token && /^[0-9a-f]{64}$/.test(token) ? token : null;
  const protocol = process.env.VERCEL === "1" ? "https:" : request.nextUrl.protocol;
  if (action !== "status") {
    const host = request.headers.get("host");
    if (!host || request.headers.get("origin") !== protocol + "//" + host) {
      return error("Use this workshop page to change a registration.", 403);
    }
    if (!knownVisitor) return error("Refresh the workshop page to start a session.", 409);
  }

  try {
    const digest = knownVisitor ? createHash("sha256").update(knownVisitor).digest("hex") : null;
    const result = await database().query("SELECT public.workshop_action($1, $2) AS workshop", [action, digest]);
    const response = NextResponse.json(result.rows[0].workshop, { headers: privateHeaders });
    if (!knownVisitor) {
      response.cookies.set(cookieName, randomBytes(32).toString("hex"), {
        httpOnly: true,
        sameSite: "lax",
        secure: protocol === "https:",
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }
    return response;
  } catch (cause) {
    const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "unknown";
    console.error("Workshop database request failed", { action, code });
    return error("Workshop registration is temporarily unavailable.", 503);
  }
}

export const GET = (request: NextRequest) => handle(request, "status");
export const POST = (request: NextRequest) => handle(request, "reserve");
export const DELETE = (request: NextRequest) => handle(request, "cancel");
