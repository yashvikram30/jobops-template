import { NextResponse } from "next/server";
import { undoMove } from "@/lib/jobops";

export const dynamic = "force-dynamic";

/** Undo a move and, for Work it, withdraw the request to Claude if the session has not started on it. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body?.id || typeof body.id !== "string" || !/^[a-f0-9-]{8}$/.test(body.id)) {
    return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "a journal id is required" }, { status: 400 });
  }
  const result = await undoMove(body.id);
  return NextResponse.json(result, { status: result.ok ? 200 : result.code === "CONFLICT" ? 409 : 500 });
}
