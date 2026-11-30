/**
 * outreach-read.mjs: applications/{slug}/outreach.md as copy-ready emails. The file is the source of truth and
 * is never rewritten. A section is a `## Title` heading, a `**Subject:**` line, then the body up to a "(note)"
 * line, a rule or the next heading. Sections with no subject are skipped. The recipient is the first address
 * in the intro above the first `##`.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

export function readOutreach(root, slug) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(slug || ""))) return { to: "", blocks: [] };
  const file = join(root, "applications", slug, "outreach.md");
  if (!existsSync(file)) return { to: "", blocks: [] };
  const text = readFileSync(file, "utf8");
  const blocks = [];
  for (const sec of text.split(/^## /m).slice(1)) {
    const nl = sec.indexOf("\n");
    const title = sec.slice(0, nl).replace(/^\d+\.\s*/, "").trim();
    const rest = sec.slice(nl + 1);
    const m = rest.match(/^\**Subject:\**[ \t]*(.+)\n/m);
    if (!m) continue;
    const body = rest.slice(m.index + m[0].length).split(/\n\(|\n---/)[0].trim();
    if (body) blocks.push({ title, subject: m[1].trim(), body });
  }
  return { to: (text.split(/\n## /)[0].match(EMAIL) || [])[0] || "", blocks };
}

/** A prefilled Gmail compose window. It only opens a draft; it never sends. */
export const gmailUrl = (to, block) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(block.subject)}&body=${encodeURIComponent(block.body)}`;

/** The application email: the first section that is not a follow-up. */
export const applicationBlock = (blocks) => blocks.find((b) => !/follow[- ]?up/i.test(b.title)) || null;
