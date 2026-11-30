#!/usr/bin/env node
/**
 * onepager-pdf.mjs: render one standalone HTML page to a PDF and a PNG with headless Chromium.
 *
 *   node scripts/onepager-pdf.mjs applications/zomco/onepager.html          # onepager.pdf + onepager.png beside it
 *   node scripts/onepager-pdf.mjs page.html --size 1240x1754                 # PNG size in px (default A4 landscape, rendered at 2x)
 *
 * For the cold segment's visual artifacts (annotated teardowns, diagrams): a picture a person can open in
 * five seconds beats a paragraph. No dependencies. Set CHROME_PATH to override the browser.
 */
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const [input, ...rest] = process.argv.slice(2);
if (!input) { console.error("Usage: node scripts/onepager-pdf.mjs <page.html> [--size WxH]"); process.exit(1); }
const si = rest.indexOf("--size");
const size = si > -1 ? rest[si + 1] : "1123x794"; // A4 landscape at 96 dpi; the PNG is rendered at 2x
const abs = resolve(input), base = abs.replace(/\.html?$/, "");
const chrome = process.env.CHROME_PATH || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"].find(existsSync);
if (!chrome) { console.error("No Chromium found. Set CHROME_PATH."); process.exit(1); }
const flags = ["--headless=new", "--disable-gpu", "--hide-scrollbars"];
execFileSync(chrome, [...flags, `--print-to-pdf=${base}.pdf`, "--no-pdf-header-footer", `file://${abs}`], { stdio: "pipe" });
execFileSync(chrome, [...flags, "--force-device-scale-factor=2", `--screenshot=${base}.png`, `--window-size=${size.replace("x", ",")}`, `file://${abs}`], { stdio: "pipe" });
console.log(`${base}.pdf\n${base}.png`);
