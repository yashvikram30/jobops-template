#!/usr/bin/env node
/**
 * add-leads.mjs: add new leads to inbox/leads.md through the one tested writer (scripts/lib/transitions.mjs `addLeads`).
 * A browser session never appends to leads.md by hand: a missing final newline once glued two rows together.
 *
 *   echo '[{"name":"Acme (Junior Dev, Espoo)","grade":"B","url":"https://...","role":"...","why":"...","posted":"2026-11-08"}]' | node scripts/add-leads.mjs
 *   node scripts/add-leads.mjs leads.json
 *
 * Each lead needs name, role, grade (A to F), url and why; posted, closes and contact are optional. A lead whose link or exact
 * name is already in leads.md is skipped and named. Prints what was added and skipped, and the Undo id.
 */
import { readFileSync } from "node:fs";
import { addLeads } from "./lib/transitions.mjs";

const file = process.argv[2];
let text;
try { text = file && file !== "-" ? readFileSync(file, "utf8") : readFileSync(0, "utf8"); } catch (e) { console.error(`could not read the input: ${e.message}`); process.exit(1); }
let leads;
try { leads = JSON.parse(text); } catch { console.error("the input is not valid JSON: expected an array of leads"); process.exit(1); }
const r = addLeads(leads);
if (!r.ok) { console.error(`${r.code}: ${r.message}`); process.exit(1); }
console.log(r.noop ? "Nothing new to add." : `Added ${r.added.length}: ${r.added.join("; ")}. Undo id ${r.id}.`);
for (const s of r.skipped || []) console.log(`  skipped ${s.name}: ${s.reason}`);
