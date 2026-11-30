#!/usr/bin/env node
/**
 * lint-skills: do the skills, the docs and the permission guards still agree with the repo?
 *
 *   node scripts/lint-skills.mjs          # exit 1 on an error
 *
 * Idea from MadsLorentzen/ai-job-search (tools/lint_skills.py and security_guards.py, MIT). With 30 skills, a
 * CLAUDE.md that names forty scripts and a headless run that depends on an allowlist, the failures are drift:
 *
 *   skills      each .claude/skills/*\/SKILL.md has frontmatter, `name` equal to its folder, a description
 *   references  every `node scripts/x.mjs` or `node gh-tools/x.mjs` named in a skill, CLAUDE.md, PLAYBOOK.md or a
 *               script header exists, and every `.claude/skills/x/` path named exists
 *   guards      the copilot rule is enforced by permissions, so check they still say what we claim: the headless
 *               allowlist in jobsearch.mjs has no unrestricted Bash and no send tool, and .gitignore still keeps
 *               machine-local state, secrets and recordings out of git
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [], warnings = [];
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const exists = (rel) => existsSync(join(ROOT, rel));

// ---- skills
const skillsDir = ".claude/skills";
const skillNames = readdirSync(join(ROOT, skillsDir)).filter((d) => statSync(join(ROOT, skillsDir, d)).isDirectory());
for (const d of skillNames) {
  const f = `${skillsDir}/${d}/SKILL.md`;
  if (!exists(f)) { errors.push(`${f}: missing`); continue; }
  const t = read(f);
  const fm = t.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) { errors.push(`${f}: no frontmatter`); continue; }
  const name = (fm[1].match(/^name:\s*(.+)$/m) || [])[1]?.trim();
  const desc = (fm[1].match(/^description:\s*(.+)$/m) || [])[1]?.trim();
  if (!name) errors.push(`${f}: frontmatter has no name`);
  else if (name !== d) errors.push(`${f}: name "${name}" does not match its folder "${d}"`);
  if (!desc || desc === ">" || desc === "|") {
    // folded block scalar: a description on the following lines is fine
    if (!/^description:\s*[>|][-+]?\s*\n\s+\S/m.test(fm[1])) errors.push(`${f}: frontmatter has no description`);
  }
}

// ---- references in docs, skills and script headers
// The video lane is DORMANT (CLAUDE.md): its scripts live in archive/original and a missing one is a warning, not drift.
const DORMANT = new Set(["job-video", "job-script"]);
const docs = ["CLAUDE.md", "PLAYBOOK.md", ...skillNames.map((d) => `${skillsDir}/${d}/SKILL.md`), ...readdirSync(join(ROOT, "scripts")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs") && f !== "lint-skills.mjs").map((f) => `scripts/${f}`)].filter(exists);
const missingRefs = new Map();
for (const f of docs) {
  const t = read(f);
  for (const m of t.matchAll(/node (scripts|gh-tools)\/([A-Za-z0-9_./-]+?\.(?:mjs|js))\b/g)) {
    const rel = `${m[1]}/${m[2]}`;
    if (/[*{<]/.test(rel) || exists(rel)) continue;
    if (!missingRefs.has(rel)) missingRefs.set(rel, new Set());
    missingRefs.get(rel).add(f);
  }
  for (const m of t.matchAll(/\.claude\/skills\/([a-z0-9-]+)\//g)) if (!skillNames.includes(m[1])) warnings.push(`${f}: names skill folder .claude/skills/${m[1]}/ which does not exist`);
}
for (const [rel, by] of missingRefs) {
  const live = [...by].filter((f) => ![...DORMANT].some((d) => f.includes(`/${d}/`)));
  const where = (live.length ? live : [...by]).slice(0, 3).join(", ");
  const msg = `${rel}: does not exist, named in ${where}${by.size > 3 ? ` (+${by.size - 3})` : ""}`;
  if (live.length) errors.push(msg); else warnings.push(`${msg} (dormant video lane)`);
}

// ---- guards
const js = read("scripts/jobsearch.mjs");
const allowed = (js.match(/const ALLOWED = \[([\s\S]*?)\n\];/) || [])[1] || "";
if (!allowed) errors.push("scripts/jobsearch.mjs: could not find the ALLOWED list the copilot rule depends on");
else {
  if (/"Bash"|"Bash\(\*\)"|"Bash\(node \*\)"|"Bash\(bash|"Bash\(sh|"Bash\(curl|"Bash\(rm/.test(allowed)) errors.push("scripts/jobsearch.mjs: the headless allowlist grants unrestricted or dangerous Bash");
  if (/(__send|__delete|__trash|send_|post_|upload)/i.test(allowed)) errors.push("scripts/jobsearch.mjs: the headless allowlist contains a send, delete or post tool (copilot, not autopilot)");
}
const ignore = read(".gitignore");
for (const must of [".env", "control/session.json", "control/queue.json", "inbox/.actions-state.json", "inbox/intents.json"]) {
  if (!ignore.split("\n").some((l) => l.trim() === must || l.trim() === `/${must}`)) errors.push(`.gitignore: no longer ignores ${must}`);
}
if (!/applications\/\*\*\/\*\.mp4/.test(ignore)) warnings.push(".gitignore: application videos are not ignored");

for (const w of warnings) console.log(`  · ${w}`);
for (const e of errors) console.log(`  ✗ ${e}`);
console.log(`lint-skills: ${skillNames.length} skills, ${docs.length} files read, ${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
