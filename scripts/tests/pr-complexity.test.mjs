import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMPLEXITY_LABELS,
  isTestFile,
  labelForScore,
  scorePullRequest,
} from "../pr-complexity-lib.mjs";

const file = (filename, changes = 10) => ({ filename, changes });

test("labels a small, tested change as low complexity", () => {
  const result = scorePullRequest({
    files: [file("backend/app/orders.py", 40), file("backend/tests/test_orders.py", 30)],
    mergedPullRequestCount: 0,
  });
  assert.equal(result.fileScore, 4);
  assert.equal(result.lineScore, 4);
  assert.equal(result.testBonus, 10);
  assert.equal(labelForScore(result.score).name, "complexity: low");
});

test("a started 40-line bucket counts even when it is partial", () => {
  const partial = scorePullRequest({
    files: Array.from({ length: 9 }, (_, index) =>
      file(`backend/app/part_${index}.py`, index === 8 ? 7 : 4),
    ),
    mergedPullRequestCount: 0,
  });
  assert.equal(partial.linesChanged, 39);
  assert.equal(partial.fileScore, 18);
  assert.equal(partial.lineScore, 2);
  assert.equal(partial.score, 20);
  assert.equal(labelForScore(partial.score).name, "complexity: medium");

  const oneLine = scorePullRequest({ files: [file("backend/app/tiny.py", 1)] });
  assert.equal(oneLine.lineScore, 2);

  const noLines = scorePullRequest({ files: [] });
  assert.equal(noLines.lineScore, 0);
  assert.equal(noLines.score, 0);
});

test("difficulty scales with breadth and depth", () => {
  const medium = scorePullRequest({
    files: Array.from({ length: 12 }, (_, index) => file(`backend/app/module_${index}.py`, 100)),
    mergedPullRequestCount: 0,
  });
  assert.equal(medium.fileScore, 24);
  assert.equal(medium.lineScore, 50);
  assert.equal(labelForScore(medium.score).name, "complexity: high");

  const critical = scorePullRequest({
    files: Array.from({ length: 60 }, (_, index) => file(`frontend/src/page_${index}.tsx`, 200)),
    mergedPullRequestCount: 0,
  });
  assert.equal(critical.fileScore, 80);
  assert.equal(critical.lineScore, 50);
  assert.equal(labelForScore(critical.score).name, "complexity: critical");
});

test("the experience discount is capped and cannot outrun size", () => {
  const big = scorePullRequest({
    files: Array.from({ length: 80 }, (_, index) => file(`backend/app/file_${index}.py`, 300)),
    mergedPullRequestCount: 500,
  });
  assert.equal(big.experienceDiscount, 20);
  assert.equal(labelForScore(big.score).name, "complexity: critical");
});

test("thresholds map scores to exactly one label", () => {
  assert.equal(labelForScore(0).name, COMPLEXITY_LABELS[0].name);
  assert.equal(labelForScore(19).name, COMPLEXITY_LABELS[0].name);
  assert.equal(labelForScore(20).name, COMPLEXITY_LABELS[1].name);
  assert.equal(labelForScore(44).name, COMPLEXITY_LABELS[1].name);
  assert.equal(labelForScore(45).name, COMPLEXITY_LABELS[2].name);
  assert.equal(labelForScore(74).name, COMPLEXITY_LABELS[2].name);
  assert.equal(labelForScore(75).name, COMPLEXITY_LABELS[3].name);
});

test("recognises Python and JavaScript test files", () => {
  for (const filename of [
    "backend/tests/test_orders.py",
    "backend/app/test_migrations.py",
    "backend/app/orders_test.py",
    "backend/tests/conftest.py",
    "frontend/src/cart.test.ts",
    "frontend/src/checkout.spec.tsx",
    "scripts/tests/release.test.mjs",
    "frontend/__tests__/cart.tsx",
  ]) {
    assert.equal(isTestFile(filename), true, filename);
  }

  for (const filename of ["backend/app/orders.py", "frontend/src/cart.ts", "scripts/release.mjs"]) {
    assert.equal(isTestFile(filename), false, filename);
  }
});
