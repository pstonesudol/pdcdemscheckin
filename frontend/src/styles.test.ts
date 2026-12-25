import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type Rule = {
  selectors: string[];
  declarations: Record<string, string>;
  media?: string;
};

function parseDeclarations(text: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const declaration of text.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim().replace(/\s+/g, " ");
    if (property) declarations[property] = value;
  }
  return declarations;
}

function parseRules(css: string, media?: string): Rule[] {
  const rules: Rule[] = [];
  let index = 0;
  while (index < css.length) {
    while (index < css.length && /\s/.test(css[index])) index++;
    if (index >= css.length) break;
    if (css[index] === "}" || css[index] === ";") {
      index++;
      continue;
    }
    const preludeStart = index;
    while (
      index < css.length &&
      css[index] !== "{" &&
      css[index] !== "}" &&
      css[index] !== ";"
    ) {
      index++;
    }
    if (index >= css.length) break;
    const prelude = css.slice(preludeStart, index).trim();
    if (css[index] === "}" || css[index] === ";") {
      index++;
      continue;
    }
    const bodyStart = index + 1;
    let depth = 1;
    index++;
    while (index < css.length && depth > 0) {
      if (css[index] === "{") depth++;
      else if (css[index] === "}") depth--;
      index++;
    }
    const body = css.slice(bodyStart, index - 1);
    if (prelude.startsWith("@media")) {
      rules.push(...parseRules(body, prelude.replace(/\s+/g, " ")));
      continue;
    }
    if (prelude.startsWith("@")) continue;
    if (!prelude) continue;
    const selectors = prelude
      .split(",")
      .map((selector) => selector.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    rules.push({ selectors, declarations: parseDeclarations(body), media });
  }
  return rules;
}

function parseStyles(): Rule[] {
  const css = readFileSync(resolve(process.cwd(), "src", "styles.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  return parseRules(css);
}

function declarationsFor(rules: Rule[], selector: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const rule of rules) {
    if (rule.media) continue;
    if (rule.selectors.includes(selector)) {
      Object.assign(declarations, rule.declarations);
    }
  }
  return declarations;
}

const TARGET_CLASSES = ["sidebar", "admin-topbar", "sidebar--open"];

function subjectCompound(selector: string): string {
  let subject = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  for (const character of selector) {
    if (character === "(") parenDepth++;
    else if (character === ")") parenDepth--;
    else if (character === "[") bracketDepth++;
    else if (character === "]") bracketDepth--;

    if (
      parenDepth === 0 &&
      bracketDepth === 0 &&
      (/\s/.test(character) || character === ">" || character === "+" || character === "~")
    ) {
      subject = "";
      continue;
    }
    subject += character;
  }
  return subject;
}

function hasClass(compound: string, className: string): boolean {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let index = 0; index < compound.length; index++) {
    const character = compound[index];
    if (character === "(") parenDepth++;
    else if (character === ")") parenDepth--;
    else if (character === "[") bracketDepth++;
    else if (character === "]") bracketDepth--;
    if (parenDepth !== 0 || bracketDepth !== 0 || character !== ".") continue;
    let end = index + 1;
    while (end < compound.length && /[\w-]/.test(compound[end])) end++;
    if (compound.slice(index + 1, end) === className) return true;
    index = end - 1;
  }
  return false;
}

function targetsLayout(selector: string): boolean {
  const subject = subjectCompound(selector);
  return TARGET_CLASSES.some((className) => hasClass(subject, className));
}

function splitTopLevelValues(value: string): string[] {
  const values: string[] = [];
  let current = "";
  let parenDepth = 0;
  for (const character of value) {
    if (character === "(") parenDepth++;
    else if (character === ")") parenDepth--;
    if (parenDepth === 0 && /\s/.test(character)) {
      if (current) values.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (current) values.push(current);
  return values;
}

const SINGLE_TOP_OFFSET_PROPERTIES = new Set([
  "top",
  "margin-top",
  "margin-block-start",
  "inset-block-start",
]);

const SHORTHAND_TOP_OFFSET_PROPERTIES = new Set([
  "inset",
  "inset-block",
  "margin",
  "margin-block",
]);

function topOffsetValue(property: string, value: string): string | undefined {
  const normalized = value.replace(/!important\s*$/i, "").trim();
  if (SINGLE_TOP_OFFSET_PROPERTIES.has(property)) return normalized;
  if (SHORTHAND_TOP_OFFSET_PROPERTIES.has(property)) {
    return splitTopLevelValues(normalized)[0] ?? normalized;
  }
  return undefined;
}

function isAllowedTopOffset(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (["auto", "initial", "unset", "revert"].includes(normalized)) return true;
  return /^0(?:\.0+)?(?:[a-z]+|%)?$/.test(normalized);
}

describe("staging label layout CSS", () => {
  const rules = parseStyles();
  const baseRules = rules.filter((rule) => !rule.media);
  const targets = [".sidebar", ".admin-topbar"] as const;

  it("pins the staging label above the sidebar and topbar", () => {
    const banner = declarationsFor(baseRules, ".env-banner");
    const sidebar = declarationsFor(baseRules, ".sidebar");
    const topbar = declarationsFor(baseRules, ".admin-topbar");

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
      const declarations = declarationsFor(baseRules, `:root[data-env-banner] ${target}`);
      expect(declarations.top).toBe("var(--env-banner-height, 0px)");
    },
  );

  it("keeps production free of staging label offsets", () => {
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        const stagingScoped = selector.includes("[data-env-banner]");
        if (!stagingScoped && targetsLayout(selector)) {
          for (const [property, value] of Object.entries(rule.declarations)) {
            const offset = topOffsetValue(property, value);
            if (offset === undefined) continue;
            expect(
              isAllowedTopOffset(offset),
              `${selector} sets ${property}: ${value}`,
            ).toBe(true);
          }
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
