/**
 * the user's profile keywords — the single source of truth for every scout.
 *
 * These used to be copy-pasted into scout.mjs and yc-scout.mjs separately, which meant a
 * tweak in one silently diverged from the other. Everything imports from here now.
 *
 * strong = the core wedge, one hit is enough to surface a posting.
 * weak   = supporting signal, needs two.
 *
 * Traceable to profile/facts.yaml. Add a keyword here only when it maps to something real in that
 * file: a keyword he can't back in an interview just buys noise. Deliberately ABSENT because his
 * depth is light or missing (facts.yaml skills.light / avoid_claiming): go, golang, kubernetes,
 * ML training, fine-tuning, data science. GenAI application engineering (llm, rag, agents) IS a
 * target tier, STRONG like web3, per the user 2026-10-05 (facts.yaml target.roles_secondary); bare "ai"
 * stays out only because nearly every posting says it.
 */
export const STRONG = [
  // primary lanes: backend, full-stack, data/scraping infrastructure (ExampleApp, Example Project, Solman)
  "backend", "back-end", "full-stack", "full stack", "fullstack",
  "typescript", "node.js", "django", "celery", "next.js", "nextjs",
  "web scraping", "scraping", "crawler", "data pipeline", "etl",
  // secondary lane: web3 (Solana/Anchor, Solidity/Foundry, Sui/Move projects)
  "solidity", "solana", "sui", "smart contract", "defi", "evm", "web3", "blockchain",
  "foundry", "ethers", "wagmi", "viem", "onchain", "on-chain",
  // secondary lane: GenAI / LLM application engineering (Example Project RAG, Nexus, example-sdk, ExampleApp LLM checkers)
  "llm", "genai", "generative ai", "rag", "ai agent", "agentic", "ai engineer", "langchain",
  // the seat shape he can actually take: new grad / intern / SDE-1
  "new grad", "new graduate", "graduate", "entry level", "entry-level", "junior", "early career",
  "intern", "internship", "sde 1", "sde-1", "sde i", "software engineer i", "associate engineer",
  "founding engineer", "first engineer",
];

/**
 * Stacks the user does not want to work in at all (the user, 2026-10-10: "do not bring me Rust related
 * roles"). A posting that names one of these anywhere in its title or text is dropped by every scout,
 * not just graded down, and the drop is counted in each scout's reject line so it is visible. This is
 * different from skills.avoid_claiming (depth he lacks): here the depth is not the point, he does not
 * want the seat. Matched on word boundaries like everything else, so "trust" and "crust" never match.
 */
export const EXCLUDED_STACK = ["rust"];
export const isExcludedStack = (text) => EXCLUDED_STACK.some((k) => new RegExp(`\\b${k}\\b`, "i").test(String(text ?? "")));

// Ordinary English words (express, node, anchor, move, monitoring, software engineer) live here or
// nowhere: boundary matching cannot tell "move fast" from Sui Move, so they must never be STRONG.
export const WEAK = [
  "software engineer", "node", "express", "monitoring", "anchor", "react", "python", "postgres", "postgresql", "mysql", "mongodb", "redis", "docker", "aws",
  "tailwind", "api", "rest", "microservices", "infra", "platform", "open source", "open-source",
  "real-time", "realtime", "websocket", "mcp",
  "remote", "visa sponsorship", "relocation", "will sponsor", "worldwide", "india", "tokyo", "japan",
];

/**
 * The story-fit set: postings where a specific real project is the pitch, not just a stack overlap.
 * Scored separately and worth +25 in the scouts, which is why it has to be boundary-matched like
 * everything else. Bare "ai" is deliberately NOT here (the original author's version had it): almost every YC
 * posting says AI, so it would hand +25 to companies with no real GenAI engineering seat. Specific
 * terms (llm, rag, agents) are fine: GenAI is a target tier for the user (2026-10-05).
 *  - ExampleApp / the scraping platform          -> scraping, crawler, monitoring, data pipeline, celery, django
 *  - Solman, Legacy, example-sdk... -> solana, sui, smart contract, nft, wallet, onchain
 *  - Example Project, Nexus, example-sdk, ExampleApp LLM checkers -> llm, genai, rag, ai agent, agentic
 *  - Example Project                    -> legal-tech, rag, civic, compliance
 *  - open-source maintainer         -> open source
 */
export const STORY = [
  "web scraping", "scraping", "crawler", "crawling", "data pipeline", "monitoring", "celery", "django",
  "change detection", "data extraction",
  "solana", "sui", "smart contract", "nft", "wallet", "onchain", "on-chain", "web3", "blockchain", "defi", "solidity",
  "legal tech", "legaltech", "legal-tech", "compliance", "rag",
  "llm", "genai", "generative ai", "ai agent", "agentic",
  "open source", "open-source",
];

/**
 * Match keywords on WORD BOUNDARIES, not substrings.
 *
 * The scouts used `text.includes(k)` from the start, which meant "defi" matched **define**,
 * **definitely** and **undefined**; "go" matched **going**, **good**, **algorithm**; "rag"
 * matched **storage** and **fragment**. Found 2026-07-30 when the board scout surfaced an
 * Android role and an advertising post as DeFi story-fits. Every scout imports this now, so
 * the same posting scores the same way everywhere.
 */
const boundary = (k) => {
  // Escape regex metacharacters (next.js, node.js), then require a non-word char either side.
  const esc = k.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  // Optional trailing "s" so a plural still counts: a posting saying "ai agents for
  // collections" or "smart contracts" is the same signal as the singular, and requiring an
  // exact match silently dropped those. Safe under the boundaries above (the "s" is inside
  // the match, so "storage" still cannot satisfy "rag").
  return new RegExp(`(?:^|[^a-z0-9])${esc}s?(?:[^a-z0-9]|$)`, "i");
};

const STRONG_RE = STRONG.map((k) => [k.trim(), boundary(k)]);
const WEAK_RE = WEAK.map((k) => [k.trim(), boundary(k)]);
const STORY_RE = STORY.map((k) => [k.trim(), boundary(k)]);

/** @returns {{strong:string[], weak:string[]}} */
export function matchKeywords(text = "") {
  const t = String(text);
  return {
    strong: STRONG_RE.filter(([, re]) => re.test(t)).map(([k]) => k),
    weak: WEAK_RE.filter(([, re]) => re.test(t)).map(([k]) => k),
  };
}

/**
 * Is this posting a story fit (worth +25)?
 *
 * yc-scout.mjs used to ask this with `/agent|llm|ai|crypto|web3|blockchain|defi/i.test(hay)`.
 * With no word boundaries, the bare `ai` alternative matched **email**, **maintain**,
 * **training**, **available** and **retail**, so an email-marketing company scored the full
 * +25 as "REACTOR/rc-agents land here". Never inline that regex again; call this.
 *
 * @returns {string[]} the matching story keywords (empty = not a story fit)
 */
export function matchStory(text = "") {
  const t = String(text);
  return STORY_RE.filter(([, re]) => re.test(t)).map(([k]) => k);
}
