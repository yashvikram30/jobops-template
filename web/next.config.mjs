import path from "node:path";
import { fileURLToPath } from "node:url";

// The app lives in web/ but reads the repo's own data layer (scripts/lib/*.mjs) at runtime, so the
// bundler root is the repo root.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export default {
  reactStrictMode: true,
  turbopack: { root },
  outputFileTracingRoot: root,
};
