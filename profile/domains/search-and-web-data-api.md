# Cluster: search and web-data APIs (scraping as a product)

Companies that sell structured data extracted from pages they do not control (SERP APIs, scraping
APIs, price and review feeds). Written 2026-10-02 for {Company}, reusable for Bright Data-style,
Apify-style and any "we parse X into JSON" company. Engineering facts about a class of system, no
numbers about any company.

## 1. The shape
- A fetch layer: proxy pool (residential and datacenter), browser or HTTP client, retries, CAPTCHA handling.
- A per-site parser layer: one parser per engine/page type, turning HTML into a documented JSON schema.
- A public contract: versioned JSON shape, error codes, success-rate and latency promises.
- Per-customer metering and a request archive, because customers dispute what a call returned.
- A support loop that doubles as the bug tracker: a customer reports "field X is missing" and that is a parser ticket.

## 2. The hard problems
1. **The target changes without notice and you find out from customers.** A layout or anti-bot change
   on the source silently turns correct parsers into wrong ones. Symptom: a stream of tiny "parse
   missing section Y" fixes, and occasionally a platform-wide outage.
2. **Failure that looks like success.** A blocked or empty page can return 200 with an empty result,
   and a retry can bill or archive it as a success. Symptom: success rate on the status page and
   success rate as the customer sees it disagree.
3. **Success rate and latency trade directly.** More retries and heavier fetching raise success and raise
   latency, and "fast" tiers exist because customers will pay to pick a side. Symptom: separate
   "light" and "fast" products per engine.
4. **Parser drift versus a stable public schema.** Every fix must keep the documented shape, or a
   customer's integration breaks. Symptom: deprecation notes and "intermittently" qualifiers.
5. **Geo and personalisation parameters.** Results depend on location, language, device, and the
   engine's own location parameters, which the engine can change. Symptom: "location parameter
   unreliable outside the US" style incident notes.
6. **Blast radius of one shared pool.** Many engines share proxies and workers, so one bad target can
   starve the rest. Symptom: an outage across all APIs from one upstream change.
7. **Parsing speed at volume.** HTML parsing is a hot path, which is why companies in this cluster
   write native parsers or swap libraries.

## 3. Standard trade-offs
- Parse in the request path (fresh, slower) versus parse async from stored HTML (re-parseable, adds storage).
- Store raw HTML so a parser fix can be re-run on history, versus storing only the parsed JSON.
- One shared fetch pool versus per-engine isolation.
- Hard-fail on a suspect page versus return a partial result, and who bears the retry cost.

## 4. Where the user's real work touches this (honest distance)
- **the scraping platform, metarank (your employer):** he researched which search engines are scrapable. His
  conclusion: DuckDuckGo and Brave are the easiest, {Company} is difficult and high maintenance, and
  official APIs work but are expensive. This is *adjacent*: research and a design view, not
  running a scraper fleet. Touches problem 1 and 3.
  **Update 2026-10-07:** the user then built a SERP service at your employer that scrapes {Company},
  DuckDuckGo and Brave (facts.yaml, CONFIRM items there). That moves this from research to a built
  thing, and it is the closest real work he has to SerpApi-style companies. Still no number, and
  nothing about its internals beyond the one sentence.
- **ExampleApp:** a refresh flow where an `is_fetched` flag on `ScrapedVersion` is the readiness signal,
  `recover_card_task` recovers a failed card without creating a duplicate version, and charset
  detection reads raw HTML (`check_charset`) to catch mojibake. Touches problem 2 (a failed fetch must
  not look like a successful one) at small scale, on Django/Celery/MySQL. Never attach a speed or
  call-count number to the refresh redesign.
- **an open-source project #154 (merged 2025-07-09):** a renderer inside a markup-transform library. Touches
  problem 4 only in the loosest sense (keeping an output shape stable). Do not stretch it.
