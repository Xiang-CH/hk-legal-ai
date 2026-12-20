import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { ZodError } from "zod";
import type pg from "pg";
import { sessionTokenSchema } from "./schema";
import { withDatabase } from "./database";

const SESSION_SECONDS = 2 * 60 * 60;
export class ContentError extends Error {
  constructor(
    message: string,
    public status = 400,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
/** Fail closed when shared-key administration has not been configured. */
function adminKey() {
  const key = process.env.CLIC_CONTENT_ADMIN_TOKEN;
  if (!key || key.length < 24)
    throw new ContentError("Content administration is not configured.", 503);
  return key;
}
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function keyVersion(key: string) {
  return createHmac("sha256", key)
    .update("clic-content-admin-session-v2")
    .digest("hex");
}
/** Admin mutations require a direct host match or a configured public proxy origin. */
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  let matches = false;
  try {
    if (origin) {
      const source = new URL(origin);
      const allowed = process.env.CLIC_ADMIN_ALLOWED_ORIGINS?.split(",").some(
        (entry) => entry.trim() === origin,
      );
      matches =
        source.origin === origin &&
        (source.protocol === "https:" || source.protocol === "http:") &&
        (source.host === host || (source.protocol === "https:" && !!allowed));
    }
  } catch {
    /* Invalid origins fail closed. */
  }
  if (
    (origin !== null && !matches) ||
    (!matches && !["GET", "HEAD"].includes(request.method)) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new ContentError("Cross-origin requests are not allowed.", 403);
}
/** Only a server-issued session token can authenticate dashboard operations. */
function sessionToken(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer (.+)$/i.exec(header)?.[1];
  return sessionTokenSchema.safeParse(token).data ?? null;
}
/** API access accepts a revocable session only; raw keys cannot bypass login throttling. */
export async function authorize(request: Request) {
  const expected = adminKey();
  checkOrigin(request);
  const token = sessionToken(request);
  if (!token)
    throw new ContentError("Please sign in to the content dashboard.", 401);
  await withDatabase(async (db) => {
    const result = await db.query(
      "SELECT 1 FROM content_admin_sessions WHERE token_hash=$1 AND key_hash=$2 AND expires_at > now()",
      [hash(token), keyVersion(expected)],
    );
    if (!result.rowCount)
      throw new ContentError(
        "Your session expired. Please sign in again.",
        401,
      );
  });
}
/** Reserve an attempt atomically before checking credentials, including concurrent requests. */
export async function login(db: pg.Client, request: Request) {
  const expected = adminKey();
  checkOrigin(request);
  const limit =
    await db.query(`INSERT INTO content_admin_login_limits (scope,attempts,reset_at)
    VALUES ('shared-dashboard',1,now()+interval '1 hour')
    ON CONFLICT (scope) DO UPDATE SET
      attempts=CASE WHEN content_admin_login_limits.reset_at <= now() THEN 1 ELSE content_admin_login_limits.attempts+1 END,
      reset_at=CASE WHEN content_admin_login_limits.reset_at <= now() THEN now()+interval '1 hour' ELSE content_admin_login_limits.reset_at END
    WHERE content_admin_login_limits.reset_at <= now() OR content_admin_login_limits.attempts < 5
    RETURNING reset_at::text AS window_end`);
  if (!limit.rowCount) {
    const reset = await db.query(
      "SELECT greatest(1,ceil(extract(epoch FROM (reset_at-now()))))::int AS seconds FROM content_admin_login_limits WHERE scope='shared-dashboard'",
    );
    const seconds: unknown = reset.rows[0]?.seconds;
    throw new ContentError(
      "Too many login attempts. Please try again in an hour.",
      429,
      typeof seconds === "number" ? seconds : 3600,
    );
  }
  const actual =
    request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (
    actual.length > 4096 ||
    !timingSafeEqual(
      Buffer.from(hash(actual), "hex"),
      Buffer.from(hash(expected), "hex"),
    )
  )
    throw new ContentError("Invalid admin access key.", 401);
  // Return only this successful reservation, never a failure or a newer window.
  await db.query(
    "UPDATE content_admin_login_limits SET attempts=attempts-1 WHERE scope='shared-dashboard' AND reset_at=$1::timestamptz AND attempts>0",
    [limit.rows[0].window_end],
  );
  const token = randomBytes(32).toString("hex");
  await db.query(
    "DELETE FROM content_admin_sessions WHERE expires_at <= now()",
  );
  await db.query(
    "INSERT INTO content_admin_sessions (token_hash,key_hash,expires_at) VALUES ($1,$2,now()+$3::int*interval '1 second')",
    [hash(token), keyVersion(expected), SESSION_SECONDS],
  );
  return token;
}
/** Revoke the browser's server-side session; expired or absent sessions can still be signed out. */
export async function logout(db: pg.Client, request: Request) {
  checkOrigin(request);
  const token = sessionToken(request);
  if (token)
    await db.query("DELETE FROM content_admin_sessions WHERE token_hash=$1", [
      hash(token),
    ]);
}
/** Return safe client errors with uncached responses and a retry delay for throttled logins. */
export function failure(error: unknown) {
  const status =
    error instanceof ContentError
      ? error.status
      : error instanceof ZodError
        ? 400
        : 500;
  const message =
    error instanceof ContentError
      ? error.message
      : error instanceof ZodError
        ? "Invalid import data. Check the workbook and selection."
        : "Import step failed. Retry to resume; no partial content changes were committed.";
  return Response.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(error instanceof ContentError && error.retryAfter
          ? { "Retry-After": String(error.retryAfter) }
          : {}),
      },
    },
  );
}
