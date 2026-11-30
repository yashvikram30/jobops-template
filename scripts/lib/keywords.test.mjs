#!/usr/bin/env node
/**
 * Regression test for scripts/lib/keywords.mjs.
 *
 *   node scripts/lib/keywords.test.mjs
 *
 * Why this file exists: keywords.mjs was written to fix substring matching across the scouts,
 * shipped with a docstring and no test, and then yc-scout.mjs kept its own `includes()` copy
 * for another day without anything noticing. reachability.mjs shipped with a backtest and had
 * no such drift. Every case in the first block is a real false positive that scored points in a live run on the
 * original pipeline. The later blocks were rewritten for the user's profile.
 *
 * Must stay at 0 failures.
 */
import { matchKeywords, matchStory, isExcludedStack, STRONG, WEAK, STORY } from "./keywords.mjs";

let failures = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) { failures++; console.log(`  ✗ ${label}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`); }
  else console.log(`  ✓ ${label}`);
};

console.log("\nSubstring false positives (the bug this module exists to prevent):");
// Each of these scored real points before word-boundary matching landed.
check("'storage' does not match rag",        matchKeywords("object storage engineer").weak.filter((k) => k === "rag"), []);
check("'leverage' does not match rag",       matchKeywords("leverage our platform").weak.filter((k) => k === "rag"), []);
check("'undefined' does not match defi",     matchKeywords("fixing undefined errors").strong, []);
check("'going'/'good' do not match go",      matchKeywords("going to be a good fit").strong, []);
check("'rapid' does not match api",          matchKeywords("rapid prototyping").weak, []);
check("'email' does not story-match ai",     matchStory("email marketing tools"), []);
check("'maintain' does not story-match ai",  matchStory("maintain training portals"), []);
check("'retail chains' stays clean",         matchStory("retail chains and supply"), []);

console.log("\nTrue positives still match:");
check("solidity",            matchKeywords("Solidity engineer, mainnet").strong, ["solidity"]);
check("next.js escapes ok",  matchKeywords("Next.js frontend").strong, ["next.js"]);
check("django + celery",     matchKeywords("Django and Celery backend").strong, ["backend", "django", "celery"]);
check("new grad seat",       matchKeywords("New Grad Software Engineer").strong, ["new grad"]);
check("scraping story",      matchStory("we build web scraping and crawler infrastructure"), ["web scraping", "scraping", "crawler"]);
check("story: on-chain",     matchStory("on-chain settlement"), ["on-chain"]);
check("rag is STRONG (GenAI tier)", matchKeywords("build RAG pipelines").strong, ["rag"]);

console.log("\nSkills the user does NOT claim must not surface a lead (facts.yaml skills.avoid_claiming):");
check("go is not a keyword",         matchKeywords("we write Go and Kubernetes").strong, []);
check("kubernetes is not a keyword", matchKeywords("kubernetes operators").weak, []);

console.log("\nBare 'ai' is not a story fit (noise), but GenAI terms are (target tier, 2026-10-05):");
// the original author's version gave bare 'ai' +25. Nearly every posting says AI, so the bare word stays out.
check("'AI platform' is not story", matchStory("AI platform for phone-first sellers"), []);
check("'Voice AI' is not story",    matchStory("Voice AI"), []);
check("llm is a story fit",         matchStory("LLM infrastructure"), ["llm"]);
check("agentic is a story fit",     matchStory("agentic workflows for support"), ["agentic"]);

console.log("\nOrdinary English words must never be STRONG (boundary matching cannot tell them apart):");
check("'move fast' is not Sui Move",  matchKeywords("we move fast").strong, []);
check("'express delivery' is weak only", matchKeywords("express delivery").strong, []);
check("'software engineer' is weak only", matchKeywords("Software Engineer, payments").strong, []);

console.log("\nPlurals count as the same signal:");
check("'smart contracts'",   matchKeywords("writing smart contracts").strong.includes("smart contract"), true);
check("'ai agents' (strong)", matchKeywords("ai agents for collections").strong.includes("ai agent"), true);
check("'llms' (strong)",      matchKeywords("serving LLMs at scale").strong.includes("llm"), true);
check("plural keeps guard",  matchKeywords("object storage").strong, []);

console.log("\nExcluded stack (the user, 2026-10-10: no Rust roles):");
check("Rust in a title is excluded",       isExcludedStack("Backend Engineer (Rust)"), true);
check("Rust anywhere in a JD is excluded", isExcludedStack("Python or Go or RUST preferred"), true);
check("'trust' and 'crust' do not match",  isExcludedStack("trust and safety, crusty bread"), false);
check("Rust is no longer a STRONG keyword", STRONG.includes("rust"), false);
check("a plain backend role is kept",      isExcludedStack("Python backend engineer"), false);

console.log("\nList hygiene:");
const dupes = (arr) => arr.filter((k, i) => arr.indexOf(k) !== i);
check("no duplicate STRONG", dupes(STRONG), []);
check("no duplicate WEAK",   dupes(WEAK), []);
check("no duplicate STORY",  dupes(STORY), []);
check("STRONG/WEAK disjoint", STRONG.filter((k) => WEAK.includes(k)), []);

console.log(failures === 0 ? "\nPASS — 0 failures\n" : `\nFAIL — ${failures} failure(s)\n`);
process.exit(failures === 0 ? 0 : 1);
