import { randomBytes } from "node:crypto";

import type { APIRequestContext, Page } from "@playwright/test";

export function organizerCredentials(): { email: string; password: string } {
  const baseURL = process.env.E2E_BASE_URL;
  if (baseURL) {
    const email = process.env.E2E_ORGANIZER_EMAIL;
    const password = process.env.E2E_ORGANIZER_PASSWORD;
    if (!email) throw new Error("E2E_ORGANIZER_EMAIL must be set when E2E_BASE_URL is set");
    if (!password) throw new Error("E2E_ORGANIZER_PASSWORD must be set when E2E_BASE_URL is set");
    return { email, password };
  }
  return {
    email: "e2e-organizer@example.com",
    password: process.env.E2E_ORGANIZER_PASSWORD as string,
  };
}

export async function signInThroughApi(request: APIRequestContext): Promise<string> {
  const { email, password } = organizerCredentials();
  const response = await request.post("/api/v1/auth/login", {
    data: { email, password },
  });
  if (!response.ok()) {
    throw new Error(`Sign-in failed with status ${response.status()}`);
  }
  const body = (await response.json()) as { csrf_token: string };
  return body.csrf_token;
}

interface CreatedMeeting {
  id: string;
  title: string;
  public_token: string;
}

export async function assertNoOpenMeeting(request: APIRequestContext): Promise<void> {
  const response = await request.get("/api/v1/public/meetings/active");
  if (!response.ok()) {
    throw new Error(`Checking for an open meeting failed with status ${response.status()}`);
  }
  const body = (await response.json()) as { active: boolean };
  if (body.active) {
    throw new Error(
      "Refusing to run the check-in e2e spec: a meeting is already open on the target app. " +
        "Close it before running this spec.",
    );
  }
}

export async function createOpenMeeting(
  request: APIRequestContext,
  csrfToken: string,
): Promise<CreatedMeeting> {
  await assertNoOpenMeeting(request);
  const title = `E2E check-in meeting ${uniqueSuffix()}`;
  const created = await request.post("/api/v1/admin/meetings", {
    headers: { "X-CSRF-Token": csrfToken },
    data: {
      title,
      starts_at: new Date().toISOString(),
    },
  });
  if (!created.ok()) {
    throw new Error(`Creating meeting failed with status ${created.status()}`);
  }
  const meeting = (await created.json()) as CreatedMeeting;
  const opened = await request.patch(`/api/v1/admin/meetings/${meeting.id}/status`, {
    headers: { "X-CSRF-Token": csrfToken },
    data: { status: "open" },
  });
  if (!opened.ok()) {
    throw new Error(`Opening meeting failed with status ${opened.status()}`);
  }
  return meeting;
}

export async function closeMeeting(
  request: APIRequestContext,
  csrfToken: string,
  id: string,
): Promise<void> {
  const response = await request.patch(`/api/v1/admin/meetings/${id}/status`, {
    headers: { "X-CSRF-Token": csrfToken },
    data: { status: "closed" },
  });
  if (!response.ok()) {
    throw new Error(`Closing meeting failed with status ${response.status()}`);
  }
}

function uniqueSuffix(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}@example.com`;
}

export async function saveScreenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `test-results/e2e/${name}.png` });
}
