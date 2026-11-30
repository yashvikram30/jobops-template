// node scripts/lib/http.test.mjs : checks the worker round-trips and reports the TLS fingerprint
import { tlsFetch, closeHttp } from "./http.mjs";
const r = await tlsFetch("https://tls.peet.ws/api/clean");
const j = await r.json();
console.log("status", r.status, "| ja3_hash", j.ja3_hash, "| http", j.http_version, "| ua", String(j.user_agent || "").slice(0, 60));
const p = await tlsFetch("https://hn.algolia.com/api/v1/search?tags=job&hitsPerPage=1");
console.log("json round-trip", p.status, Array.isArray((await p.json()).hits));
closeHttp();
