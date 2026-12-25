import { expect, test } from "@playwright/test";

import { saveScreenshot } from "./support/app";

test("organizer sign-in link reaches the admin sign-in page", async ({ page, request }) => {
  const active = await request.get("/api/v1/public/meetings/active");
  const activeBody = (await active.json()) as { active: boolean };
  expect(
    activeBody.active,
    "an open meeting redirects the landing page before the link can be reached",
  ).toBe(false);

  await page.goto("/");
  await expect(page.getByText("No meeting is active")).toBeVisible();

  await page.getByRole("link", { name: /Organizer sign-in/ }).click();

  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Organizer workspace" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  await saveScreenshot(page, "landing");
});
