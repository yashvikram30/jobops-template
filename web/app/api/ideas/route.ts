import { NextResponse } from "next/server";
import { createIdea, createQuickIdea, getIdeas } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export async function GET() { return NextResponse.json({ ok: true, ideas: await getIdeas() }); }

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "body is not JSON" }, { status: 400 });
  if (typeof b.quick === "string") {
    const q = await createQuickIdea(b.quick);
    return NextResponse.json(q, { status: q.ok ? 200 : q.code === "LOCKED" ? 423 : q.code === "BAD_REQUEST" ? 400 : 500 });
  }
  const r = await createIdea({ title: b.title, notes: b.notes, status: b.status, tags: b.tags, due: b.due, company: b.company });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "LOCKED" ? 423 : r.code === "BAD_REQUEST" ? 400 : 500 });
}
