import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  createDraftMeetings,
  saveScreenshot,
  signInThroughApi,
  signInThroughUi,
} from "./support/app";

const DESKTOP_VIEWPORT = { width: 1280, height: 720 };
const NARROW_VIEWPORT = { width: 390, height: 844 };
const SCROLL_Y = 600;
const DRAFT_MEETINGS = 15;

test.beforeEach(async ({ page, request }) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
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

async function stubStagingEnvironment(page: Page): Promise<void> {
  await page.route("**/api/v1/public/config", (route) =>
    route.fulfill({ json: { environment: "staging" } }),
  );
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
    .poll(
      async () => Math.abs((await page.evaluate(() => window.scrollY)) - SCROLL_Y),
      {
        message: `The page should scroll to about y ${SCROLL_Y}`,
      },
    )
    .toBeLessThanOrEqual(5);
}

async function waitForMeasuredLabel(page: Page): Promise<void> {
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
}

async function openDrawer(page: Page): Promise<void> {
  await page.locator(".mobile-menu").click();
  await expect(page.locator(".sidebar--open")).toHaveCount(1);
  await expect
    .poll(
      async () => {
        const box = await page.locator(".sidebar").boundingBox();
        return box ? Math.abs(box.x) : Number.POSITIVE_INFINITY;
      },
      { message: "The sidebar drawer should finish sliding open at the left edge" },
    )
    .toBeLessThanOrEqual(1);
}

async function expectLabelAboveInStackingOrder(page: Page): Promise<void> {
  const zIndexes = await page.evaluate(() => {
    const readZIndex = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).zIndex : null;
    };
    return {
      label: readZIndex(".env-banner"),
      sidebar: readZIndex(".sidebar"),
      topbar: readZIndex(".admin-topbar"),
    };
  });
  const parseZIndex = (value: string | null, name: string): number => {
    expect(value, `${name} should have a computed z-index`).not.toBeNull();
    const parsed = Number(value);
    expect(Number.isFinite(parsed), `${name} should have a numeric z-index`).toBe(true);
    return parsed;
  };
  const labelZ = parseZIndex(zIndexes.label, "The staging label");
  const sidebarZ = parseZIndex(zIndexes.sidebar, "The sidebar");
  const topbarZ = parseZIndex(zIndexes.topbar, "The admin topbar");
  expect(
    labelZ,
    "The staging label z-index should be above the sidebar z-index",
  ).toBeGreaterThan(sidebarZ);
  expect(
    labelZ,
    "The staging label z-index should be above the admin topbar z-index",
  ).toBeGreaterThan(topbarZ);
}

async function expectLabelIsTopmostAtMidpoint(page: Page): Promise<void> {
  const labelOwnsMidpoint = await page.evaluate(() => {
    const labelElement = document.querySelector(".env-banner");
    if (!labelElement) return false;
    const rect = labelElement.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit !== null && (hit === labelElement || labelElement.contains(hit));
  });
  expect(
    labelOwnsMidpoint,
    "The staging label should be the topmost element at its own midpoint",
  ).toBe(true);
}

async function expectNoTopOffset(page: Page, selector: string): Promise<void> {
  const box = await boundingBox(page, selector);
  expect(
    Math.abs(box.y),
    `${selector} should start at viewport y 0 without the staging label`,
  ).toBeLessThanOrEqual(1);
  const offsets = await page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { top: style.top, marginTop: style.marginTop };
  });
  expect(
    offsets.top,
    `${selector} should have no top offset without the staging label`,
  ).toBe("0px");
  expect(
    offsets.marginTop,
    `${selector} should have no top margin offset without the staging label`,
  ).toBe("0px");
}

test("the staging label sits above the organizer sidebar at desktop width", async ({ page }) => {
  await stubStagingEnvironment(page);
  await signInThroughUi(page);
  await openLongMeetingsPage(page);
  await waitForMeasuredLabel(page);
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

  await expectLabelAboveInStackingOrder(page);
  await expectLabelIsTopmostAtMidpoint(page);

  const firstLink = await boundingBox(page, ".sidebar nav a");
  expect(
    firstLink.y,
    "The first sidebar link should start below the staging label",
  ).toBeGreaterThanOrEqual(labelBottom - 1);
  expect(
    firstLink.y + firstLink.height,
    "The first sidebar link should be fully inside the viewport",
  ).toBeLessThanOrEqual(DESKTOP_VIEWPORT.height + 1);
  expect(
    firstLink.x,
    "The first sidebar link should be fully inside the viewport",
  ).toBeGreaterThanOrEqual(-1);
  expect(
    firstLink.x + firstLink.width,
    "The first sidebar link should be fully inside the viewport",
  ).toBeLessThanOrEqual(DESKTOP_VIEWPORT.width + 1);

  await saveScreenshot(page, "staging-label");
});

test("without the staging label the sidebar and topbar start at the top of the window", async ({
  page,
}) => {
  await signInThroughUi(page);
  await openLongMeetingsPage(page);

  expect(await page.locator("html").getAttribute("data-env-banner")).toBeNull();
  await expect(page.locator(".env-banner")).toHaveCount(0);

  await scrollMeetingsPage(page);

  await expectNoTopOffset(page, ".sidebar");
  await expectNoTopOffset(page, ".admin-topbar");
});

test("the staging label sits above the organizer topbar and opened drawer at narrow width", async ({
  page,
}) => {
  await page.setViewportSize(NARROW_VIEWPORT);
  await stubStagingEnvironment(page);
  await signInThroughUi(page);
  await openLongMeetingsPage(page);
  await waitForMeasuredLabel(page);
  await scrollMeetingsPage(page);

  const label = await boundingBox(page, ".env-banner");
  expect(
    Math.abs(label.y),
    "The sticky label should start at the top of the viewport after scrolling",
  ).toBeLessThanOrEqual(1);
  expect(label.height, "The staging label should have a visible height").toBeGreaterThan(0);
  const labelBottom = label.y + label.height;

  const topbar = await boundingBox(page, ".admin-topbar");
  expect(
    Math.abs(topbar.y - labelBottom),
    "The admin topbar should start right below the staging label",
  ).toBeLessThanOrEqual(1);
  expect(
    labelBottom,
    "The staging label should not overlap the admin topbar",
  ).toBeLessThanOrEqual(topbar.y + 1);

  await openDrawer(page);
  const sidebar = await boundingBox(page, ".sidebar");
  expect(
    Math.abs(sidebar.y - labelBottom),
    "The opened sidebar drawer should start right below the staging label",
  ).toBeLessThanOrEqual(1);
  expect(
    labelBottom,
    "The staging label should not overlap the sidebar drawer",
  ).toBeLessThanOrEqual(sidebar.y + 1);

  await expectLabelAboveInStackingOrder(page);
  await expectLabelIsTopmostAtMidpoint(page);
});

test("without the staging label the narrow topbar and opened drawer start at the top of the window", async ({
  page,
}) => {
  await page.setViewportSize(NARROW_VIEWPORT);
  await signInThroughUi(page);
  await openLongMeetingsPage(page);

  expect(await page.locator("html").getAttribute("data-env-banner")).toBeNull();
  await expect(page.locator(".env-banner")).toHaveCount(0);

  await scrollMeetingsPage(page);

  await expectNoTopOffset(page, ".admin-topbar");
  await openDrawer(page);
  await expectNoTopOffset(page, ".sidebar");
});
