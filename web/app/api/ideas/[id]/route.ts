import { NextResponse } from "next/server";
import { patchIdea, purgeIdea } from "@/lib/jobops";

export const dynamic = "force-dynamic";
const ID = /^[a-f0-9]{8}$/;
const code = (r: { ok: boolean; code?: string }) => (r.ok ? 200 : r.code === "NOT_FOUND" ? 404 : r.code === "LOCKED" ? 423 : r.code === "BAD_REQUEST" || r.code === "INVALID_TRANSITION" ? 400 : 500);

/** Change an idea: title, notes, status (including dropped and back), tags, due, company. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "that is not an idea id" }, { status: 400 });
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "body is not JSON" }, { status: 400 });
  const patch: Record<string, unknown> = {};
  for (const k of ["title", "notes", "status", "tags", "due", "company"]) if (k in b) patch[k] = b[k];
  const r = await patchIdea(id, patch);
  return NextResponse.json(r, { status: code(r) });
}

/** Delete for good. Only a dropped idea can be removed; a live one has to be dropped first. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "that is not an idea id" }, { status: 400 });
  const r = await purgeIdea(id);
  return NextResponse.json(r, { status: code(r) });
}
