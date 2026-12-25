import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type Rule = {
  selectors: string[];
  declarations: Record<string, string>;
};

function parseStyles(): Rule[] {
  const css = readFileSync(resolve(process.cwd(), "src", "styles.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const rules: Rule[] = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(rulePattern)) {
    const selectorText = match[1].trim();
    if (selectorText.startsWith("@")) continue;
    const selectors = selectorText
      .split(",")
      .map((selector) => selector.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const declarations: Record<string, string> = {};
    for (const declaration of match[2].split(";")) {
      const colon = declaration.indexOf(":");
      if (colon === -1) continue;
      const property = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim().replace(/\s+/g, " ");
      if (property) declarations[property] = value;
    }
    rules.push({ selectors, declarations });
  }
  return rules;
}

function declarationsFor(rules: Rule[], selector: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const rule of rules) {
    if (rule.selectors.includes(selector)) {
      Object.assign(declarations, rule.declarations);
    }
  }
  return declarations;
}

function tailSelector(selector: string): string {
  const parts = selector.trim().split(/\s+/);
  return parts[parts.length - 1];
}

describe("staging label layout CSS", () => {
  const rules = parseStyles();
  const targets = [".sidebar", ".admin-topbar"] as const;

  it("pins the staging label above the sidebar and topbar", () => {
    const banner = declarationsFor(rules, ".env-banner");
    const sidebar = declarationsFor(rules, ".sidebar");
    const topbar = declarationsFor(rules, ".admin-topbar");

    expect(banner.position).toBe("sticky");
    expect(banner.top).toBe("0");
    const bannerZ = Number(banner["z-index"]);
    const sidebarZ = Number(sidebar["z-index"]);
    const topbarZ = Number(topbar["z-index"]);
    expect(Number.isFinite(bannerZ)).toBe(true);
    expect(Number.isFinite(sidebarZ)).toBe(true);
    expect(Number.isFinite(topbarZ)).toBe(true);
    expect(bannerZ).toBeGreaterThan(sidebarZ);
    expect(bannerZ).toBeGreaterThan(topbarZ);
  });

  it.each(targets)(
    "offsets %s by the measured staging label height while the label is shown",
    (target) => {
      const declarations = declarationsFor(rules, `:root[data-env-banner] ${target}`);
      expect(declarations.top).toBe("var(--env-banner-height, 0px)");
    },
  );

  it("keeps production free of staging label offsets", () => {
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        const tail = tailSelector(selector);
        if (
          targets.some((target) => tail === target) &&
          !selector.startsWith(":root[data-env-banner]")
        ) {
          expect(rule.declarations.top ?? "0").toBe("0");
        }
        for (const value of Object.values(rule.declarations)) {
          if (value.includes("--env-banner-height")) {
            expect(selector).toContain("[data-env-banner]");
          }
        }
      }
    }
  });
});
