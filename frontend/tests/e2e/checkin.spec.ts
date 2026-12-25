import { APIRequestContext, expect, request as playwrightRequest, test } from "@playwright/test";

import { closeMeeting, createOpenMeeting, saveScreenshot, signInThroughApi, uniqueEmail } from "./support/app";

let apiContext: APIRequestContext;
let csrfToken: string;
let meetingId: string | undefined;
let publicToken: string;
let meetingTitle: string;

test.beforeAll(async ({ baseURL }) => {
  apiContext = await playwrightRequest.newContext({ baseURL });
  csrfToken = await signInThroughApi(apiContext);
  const meeting = await createOpenMeeting(apiContext, csrfToken);
  meetingId = meeting.id;
  publicToken = meeting.public_token;
  meetingTitle = meeting.title;
});

test.afterAll(async () => {
  try {
    if (meetingId) {
      await closeMeeting(apiContext, csrfToken, meetingId);
    }
  } finally {
    await apiContext.dispose();
  }
});

test("an attendee checks in on an open meeting", async ({ page }) => {
  await page.goto(`/checkin/${publicToken}`);
  await expect(page.getByRole("heading", { name: meetingTitle })).toBeVisible();

  const email = uniqueEmail("e2e-attendee");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByLabel("First name").fill("Ella");
  await page.getByLabel("Last name").fill("Example");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create profile & check in" }).click();

  await expect(page.getByText(/checked in/i)).toBeVisible();
  await expect(page.getByText("Ella", { exact: false })).toBeVisible();

  await saveScreenshot(page, "checkin");
});
