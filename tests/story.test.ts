import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { compareDumps, deltaTotals } from "../src/compare";
import { groupJobs } from "../src/grouping";
import { findPoison, noOverrides, poisonJobs } from "../src/poison";
import { readDump } from "../src/read-dump";

function story(name: string) {
  const text = readFileSync(new URL(`../samples/story/${name}`, import.meta.url), "utf8");
  return readDump(name, text).jobs;
}

/** docs/fixtures.md and the first-run demo quote these numbers. */
describe("checkout story samples", () => {
  const monday = story("checkout-monday.jsonl");
  const tuesday = story("checkout-tuesday.jsonl");

  it("Monday has 12 jobs in 5 groups", () => {
    expect(monday).toHaveLength(12);
    expect(groupJobs(monday).map((group) => [group.errorClass, group.count])).toEqual([
      ["GatewayTimeout", 4],
      ["CardDeclined", 3],
      ["SMTPAuthenticationError", 2],
      ["ValidationError", 2],
      ["HTTPError", 1],
    ]);
  });

  it("Monday has 4 poison jobs: one by attempts, three by repeats", () => {
    const poison = poisonJobs(monday, findPoison(monday), noOverrides).map((job) => job.id);

    expect(poison.sort()).toEqual(["pay-4104", "pay-4110", "pay-4111", "pay-4112"]);
  });

  it("Tuesday against Monday is 2 new, 6 gone, 6 still failing, 1 redriven", () => {
    expect(deltaTotals(compareDumps(monday, tuesday))).toMatchObject({ added: 2, gone: 6, still: 6, redriven: 1 });
  });
});
