import { readFileSync } from "node:fs";
import { safeFile } from "@/lib/jobops";

export const dynamic = "force-dynamic";

/** Serves a PDF or image from applications/{slug}/ for the "Resume" and "Cover letter" buttons. Nothing else. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const f = safeFile(u.searchParams.get("slug") || "", u.searchParams.get("name") || "");
  if (!f) return new Response("not found", { status: 404 });
  return new Response(readFileSync(f.path), { headers: { "content-type": f.type, "cache-control": "no-cache", "content-disposition": "inline" } });
}
