import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  createDraftMeetings,
  saveScreenshot,
  signInThroughApi,
  signInThroughUi,
} from "./support/app";

const VIEWPORT = { width: 1280, height: 720 };
const SCROLL_Y = 600;
const DRAFT_MEETINGS = 15;

test.beforeEach(async ({ page, request }) => {
  await page.setViewportSize(VIEWPORT);
  const csrfToken = await signInThroughApi(request);
  await createDraftMeetings(request, csrfToken, DRAFT_MEETINGS);
});

async function boundingBox(page: Page, selector: string) {
  const locator = page.locator(selector).first();
  await expect(locator, `${selector} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${selector} has no bounding box`);
  return box;
}

async function openLongMeetingsPage(page: Page): Promise<void> {
  await page.goto("/admin/meetings");
  await expect(page.getByRole("heading", { name: "Meetings", exact: true })).toBeVisible();
  await expect
    .poll(
      async () => {
        const height = await page.evaluate(() => ({
          scrollHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        }));
        return height.scrollHeight - height.innerHeight;
      },
      {
        message:
          "The meetings page must be at least 400px taller than the window so the scroll test is meaningful",
      },
    )
    .toBeGreaterThanOrEqual(400);
}

async function scrollMeetingsPage(page: Page): Promise<void> {
  await page.evaluate((y) => window.scrollTo(0, y), SCROLL_Y);
  await expect
    .poll(() => page.evaluate(() => window.scrollY), {
      message: `The page should scroll to y ${SCROLL_Y}`,
    })
    .toBe(SCROLL_Y);
}

test("the staging label sits above the organizer sidebar at desktop width", async ({ page }) => {
  await page.route("**/api/v1/public/config", (route) =>
    route.fulfill({ json: { environment: "staging" } }),
  );

  await signInThroughUi(page);
  await openLongMeetingsPage(page);

  await expect(page.locator("html[data-env-banner]")).toHaveCount(1);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue("--env-banner-height"),
          ),
        ),
      { message: "The staging label height should be measured as a positive pixel value" },
    )
    .toBeGreaterThan(0);

  await scrollMeetingsPage(page);

  const label = await boundingBox(page, ".env-banner");
  expect(
    Math.abs(label.y),
    "The sticky label should start at the top of the viewport after scrolling",
  ).toBeLessThanOrEqual(1);
  expect(label.height, "The staging label should have a visible height").toBeGreaterThan(0);

  const sidebar = await boundingBox(page, ".sidebar");
  const topbar = await boundingBox(page, ".admin-topbar");
  const labelBottom = label.y + label.height;

  expect(
    Math.abs(sidebar.y - labelBottom),
    "The sidebar should start right below the staging label",
  ).toBeLessThanOrEqual(1);
  expect(
    labelBottom,
    "The staging label should not overlap the sidebar",
  ).toBeLessThanOrEqual(sidebar.y + 1);
  expect(
    labelBottom,
    "The staging label should not overlap the admin topbar",
  ).toBeLessThanOrEqual(topbar.y + 1);

  const labelOwnsMidpoint = await page.evaluate(() => {
    const labelElement = document.querySelector(".env-banner");
    if (!labelElement) return false;
    const rect = labelElement.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit !== null && (hit === labelElement || labelElement.contains(hit));
  });
  expect(
    labelOwnsMidpoint,
    "The staging label should be above the sidebar and topbar in stacking order",
  ).toBe(true);

  const firstLink = await boundingBox(page, ".sidebar nav a");
  expect(
    firstLink.y,
    "The first sidebar link should start below the staging label",
  ).toBeGreaterThanOrEqual(labelBottom - 1);
  expect(
    firstLink.y + firstLink.height,
    "The first sidebar link should be fully inside the viewport",
  ).toBeLessThanOrEqual(VIEWPORT.height + 1);
  expect(
    firstLink.x,
    "The first sidebar link should be fully inside the viewport",
  ).toBeGreaterThanOrEqual(-1);
  expect(
    firstLink.x + firstLink.width,
    "The first sidebar link should be fully inside the viewport",
  ).toBeLessThanOrEqual(VIEWPORT.width + 1);

  await saveScreenshot(page, "staging-label");
});

test("without the staging label the sidebar starts at the top of the window", async ({ page }) => {
  await signInThroughUi(page);
  await openLongMeetingsPage(page);

  expect(await page.locator("html").getAttribute("data-env-banner")).toBeNull();
  await expect(page.locator(".env-banner")).toHaveCount(0);

  await scrollMeetingsPage(page);

  const sidebar = await boundingBox(page, ".sidebar");
  expect(
    Math.abs(sidebar.y),
    "Without the staging label the sidebar should start at viewport y 0",
  ).toBeLessThanOrEqual(1);
});
