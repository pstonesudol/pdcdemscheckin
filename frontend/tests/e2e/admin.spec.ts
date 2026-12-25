import { expect, test } from "@playwright/test";

import { organizerCredentials, saveScreenshot } from "./support/app";

function nextHourLocal(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

test("admin signs in and creates a meeting through the UI", async ({ page }) => {
  const { email, password } = organizerCredentials();

  await page.goto("/admin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  await page.getByRole("link", { name: "Meetings" }).click();
  await expect(page).toHaveURL(/\/admin\/meetings$/);

  await page.getByRole("button", { name: "New meeting" }).click();

  const title = `E2E admin meeting ${Date.now()}`;
  await page.getByLabel("Meeting title").fill(title);
  await page.getByLabel("Date and time").fill(nextHourLocal());
  await page.getByRole("button", { name: "Create meeting" }).click();

  await expect(page.locator(".drawer__head").getByText(title)).toBeVisible();
  await page.locator(".drawer__head button.icon-button").click();

  await expect(page.locator(".meeting-list").getByText(title)).toBeVisible();

  await saveScreenshot(page, "admin");
});
