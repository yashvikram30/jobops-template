import { NextResponse } from "next/server";
import { previewMove } from "@/lib/jobops";

export const dynamic = "force-dynamic";

/** What a move would change, with nothing written. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body?.company || !body?.to) return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "company and target are required" }, { status: 400 });
  return NextResponse.json(await previewMove(body));
}
