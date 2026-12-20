import { failure, login, logout } from "@/lib/content-admin/auth";
import { withDatabase } from "@/lib/content-admin/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  try {
    const token = await withDatabase((db) => login(db, request));
    return Response.json({ token }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await withDatabase((db) => logout(db, request));
    return Response.json({ authenticated: false }, { headers });
  } catch (error) {
    return failure(error);
  }
}
