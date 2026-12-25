import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

import { createTempDatabasePath } from "./tests/e2e/support/temp-database";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(dirname, "..");

const externalBaseUrl = process.env.E2E_BASE_URL;

function parseExternalBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error(
      `E2E_BASE_URL must point to localhost or 127.0.0.1, got "${url.hostname}"`,
    );
  }
  return value;
}

if (externalBaseUrl) {
  for (const name of ["E2E_ORGANIZER_EMAIL", "E2E_ORGANIZER_PASSWORD"]) {
    if (!process.env[name]) {
      throw new Error(`${name} must be set when E2E_BASE_URL is set`);
    }
  }
}

process.env.E2E_ORGANIZER_PASSWORD ||= randomBytes(24).toString("base64url");
process.env.PDC_SESSION_SECRET ||= randomBytes(24).toString("base64url");

// A failed test would otherwise get a snapshot of its page saved next to the results, and a
// sign-in form that is still filled would put the organizer password in that file.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";

const port = process.env.E2E_PORT ?? "8137";
const baseURL = externalBaseUrl ? parseExternalBaseUrl(externalBaseUrl) : `http://127.0.0.1:${port}`;
const tempDatabasePath = externalBaseUrl ? undefined : createTempDatabasePath();

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  // Second guard for the password: no per-test output folder is kept. The screenshots in
  // test-results/e2e are written by the specs themselves and are not affected.
  preserveOutput: "never",
  use: {
    baseURL,
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  globalTeardown: externalBaseUrl ? undefined : "./tests/e2e/support/global-teardown.ts",
  webServer: externalBaseUrl
    ? undefined
    : {
        command: [
          "npm --prefix frontend run build",
          "uv run python frontend/tests/e2e/support/prepare_database.py",
          "uv run python -m pdcdemscheckin.seed",
          `uv run sanic pdcdemscheckin.app:app --host=127.0.0.1 --port=${port} --workers=1`,
        ].join(" && "),
        cwd: repoRoot,
        url: `${baseURL}/api/health`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
          PDC_ENVIRONMENT: "development",
          PDC_DATABASE_URL: `sqlite+aiosqlite:///${tempDatabasePath}`,
          PDC_PUBLIC_BASE_URL: baseURL,
          PDC_SESSION_SECRET: process.env.PDC_SESSION_SECRET as string,
          PDC_SEED_ADMIN_EMAIL: "e2e-organizer@example.com",
          PDC_SEED_ADMIN_PASSWORD: process.env.E2E_ORGANIZER_PASSWORD as string,
          PDC_SEED_ADMIN_NAME: "E2E Organizer",
          PDC_SECURE_COOKIES: "false",
          PDC_FRONTEND_DIST: "frontend/dist",
          PDC_ONETAP_API_KEY: "",
          PDC_PROXIES_COUNT: "0",
          PDC_LOGIN_RATE_LIMIT: "50",
        },
      },
});
