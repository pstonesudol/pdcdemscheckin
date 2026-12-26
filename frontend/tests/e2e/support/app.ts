import { randomBytes } from "node:crypto";

import { expect } from "@playwright/test";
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

// Playwright records the value given to fill(), type() and similar calls in step titles and
// failure call logs, and a failed expect() or a failed test can save a snapshot of the page,
// which includes what a filled field holds. So the organizer password is never passed to those
// calls, every error raised while it is in play is rebuilt without it, and the sign-in form is
// emptied before a failure can surface.
function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join("[redacted]") : text;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function clearPasswordFields(page: Page): Promise<void> {
  try {
    await page.evaluate(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      for (const input of document.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
        setValue?.call(input, "");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
  } catch {
    // A page that cannot be emptied is closed instead, so nothing can snapshot it.
    await page.close().catch(() => undefined);
  }
}

export async function signInThroughUi(page: Page): Promise<void> {
  const { email, password } = organizerCredentials();

  await page.goto("/admin");
  const passwordField = page.getByLabel("Password");
  await expect(page.getByLabel("Email"), "sign-in form: email field").toBeEditable();
  await expect(passwordField, "sign-in form: password field").toBeEditable();
  await page.getByLabel("Email").fill(email);

  let step = "entering the password";
  let status: number;
  try {
    // Sets the value the way React expects, without a Playwright call that would log it.
    await passwordField.evaluate(
      (input, value) => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setValue?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      },
      password,
      { timeout: 5_000 },
    );

    step = "submitting the form";
    const responsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/v1/auth/login",
      { timeout: 10_000 },
    );
    responsePromise.catch(() => undefined);
    await page.getByRole("button", { name: "Sign in" }).click({ timeout: 5_000 });

    step = "waiting for the sign-in response";
    status = (await responsePromise).status();
  } catch (error) {
    await clearPasswordFields(page);
    throw new Error(
      `Organizer sign-in through the UI failed while ${step}: ${redact(errorMessage(error), password)}`,
    );
  }

  await clearPasswordFields(page);
  if (status < 200 || status >= 300) {
    throw new Error(`Organizer sign-in through the UI failed with status ${status}`);
  }
}

export async function signInThroughApi(request: APIRequestContext): Promise<string> {
  const { email, password } = organizerCredentials();
  let status: number;
  let body: unknown;
  try {
    const response = await request.post("/api/v1/auth/login", {
      data: { email, password },
    });
    status = response.status();
    body = response.ok() ? await response.json() : undefined;
  } catch (error) {
    throw new Error(
      `Organizer sign-in through the API failed: ${redact(errorMessage(error), password)}`,
    );
  }
  if (status < 200 || status >= 300) {
    throw new Error(`Organizer sign-in through the API failed with status ${status}`);
  }
  return (body as { csrf_token: string }).csrf_token;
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

export async function createDraftMeetings(
  request: APIRequestContext,
  csrfToken: string,
  count: number,
): Promise<CreatedMeeting[]> {
  const meetings: CreatedMeeting[] = [];
  const baseTime = Date.now();
  for (let index = 0; index < count; index += 1) {
    const created = await request.post("/api/v1/admin/meetings", {
      headers: { "X-CSRF-Token": csrfToken },
      data: {
        title: `E2E draft meeting ${uniqueSuffix()}-${index}`,
        starts_at: new Date(baseTime + index * 60_000).toISOString(),
      },
    });
    if (!created.ok()) {
      throw new Error(`Creating draft meeting failed with status ${created.status()}`);
    }
    meetings.push((await created.json()) as CreatedMeeting);
  }
  return meetings;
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
