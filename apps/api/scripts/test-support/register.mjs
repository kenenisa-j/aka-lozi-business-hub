// Lets plain Node run the backend's TypeScript (with "@/..." imports) for integration tests.
// Usage: node --experimental-strip-types --no-warnings --import ./scripts/test-support/register.mjs <test>.mjs
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

process.env.API_ROOT = process.cwd();
register("./hooks.mjs", import.meta.url);

// Read .env without printing anything.
const envFile = path.join(process.cwd(), ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0 && !line.startsWith("#")) {
      const key = line.slice(0, i).trim();
      if (!(key in process.env)) process.env[key] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
}
void pathToFileURL;
