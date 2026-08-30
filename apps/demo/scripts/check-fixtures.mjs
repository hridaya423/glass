#!/usr/bin/env node

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const FIXTURES = [
  {
    id: "clipped-tooltip",
    file: "styles.css",
    mustContain: "overflow: hidden;",
  },
  {
    id: "flex-overflow",
    file: "styles.css",
    mustContain: "text-overflow: ellipsis;",
    mustNotContain: "min-width: 0;",
  },
  {
    id: "z-index-stacking",
    file: "styles.css",
    mustContain: "z-index: 10;",
  },
];

let failures = 0;
const check = (label, ok, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  " + extra : ""}`);
};

for (const fixture of FIXTURES) {
  const dir = join(root, "src", "fixtures", fixture.id);
  const cssPath = join(dir, fixture.file);
  const expectedPath = join(dir, "expected.txt");

  check(`${fixture.id}: directory exists`, existsSync(dir));

  check(`${fixture.id}: expected.txt exists`, existsSync(expectedPath));
  if (existsSync(expectedPath)) {
    const body = readFileSync(expectedPath, "utf8");
    check(`${fixture.id}: expected.txt documents the bug`, /THE BUG/.test(body));
    check(`${fixture.id}: expected.txt documents the fix`, /EXPECTED FIX/.test(body));
    check(
      `${fixture.id}: expected.txt says what must not happen`,
      /MUST NOT HAPPEN/.test(body)
    );
    check(`${fixture.id}: expected.txt has a spoken example`, /WHAT TO SPEAK/.test(body));
  }

  check(`${fixture.id}: ${fixture.file} exists`, existsSync(cssPath));
  if (existsSync(cssPath)) {
    const css = readFileSync(cssPath, "utf8");
    check(
      `${fixture.id}: the bug is still present`,
      css.includes(fixture.mustContain),
      css.includes(fixture.mustContain) ? "" : `missing: ${fixture.mustContain}`
    );
    if (fixture.mustNotContain) {
      check(
        `${fixture.id}: the fix is not already present`,
        !css.includes(fixture.mustNotContain),
        css.includes(fixture.mustNotContain) ? `found: ${fixture.mustNotContain}` : ""
      );
    }
  }
}

console.log(
  failures === 0
    ? "\nAll fixtures are still broken, as intended."
    : `\n${failures} check(s) failed.`
);
process.exit(failures === 0 ? 0 : 1);
