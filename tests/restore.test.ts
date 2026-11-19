import { describe, expect, it } from "vitest";

import { editPayload, isIncluded, noEdits, payloadText, setIncluded } from "../src/edits";
import { emptyFilter } from "../src/filters";
import { markPoison, noOverrides } from "../src/poison";
import { isSameDump, restoreSession } from "../src/session/restore";
import { serializeSession, type SessionInput } from "../src/session/serialize";
import { dumpOrder } from "../src/sorting";
import { makeJob } from "./job-factory";

const jobs = [
  makeJob({ id: "j-1", queue: "orders", errorClass: "TimeoutError" }),
  makeJob({ id: "j-2", queue: "orders", errorClass: "CardDeclined" }),
  makeJob({ id: "j-3", queue: "billing", errorClass: "TimeoutError" }),
];

function save(overrides: Partial<SessionInput> = {}) {
  let edits = editPayload(noEdits, "j-1", '{"fixed":true}', "{}");
  edits = setIncluded(edits, ["j-1", "j-3"], true);
  return serializeSession({
    source: "orders-dlq.json",
    jobs,
    filter: emptyFilter,
    sort: dumpOrder,
    selectedGroupId: "g-0badc0de",
    selectedJobId: "j-3",
    edits,
    overrides: markPoison(noOverrides, "j-2", "poison"),
    savedAt: new Date("2026-11-19T18:00:00Z"),
    ...overrides,
  });
}

describe("restoreSession", () => {
  it("brings back edits, retry flags, overrides, and selection on the same dump", () => {
    const restored = restoreSession(save(), jobs);

    expect(restored.sameDump).toBe(true);
    expect(restored.dropped).toBe(0);
    expect(payloadText(restored.edits, "j-1", "{}")).toBe('{"fixed":true}');
    expect(isIncluded(restored.edits, "j-3")).toBe(true);
    expect(restored.overrides.get("j-2")).toBe("poison");
    expect(restored.selectedGroupId).toBe("g-0badc0de");
    expect(restored.selectedJobId).toBe("j-3");
  });

  it("applies what still matches to a later dump and counts the rest", () => {
    const later = [jobs[0], makeJob({ id: "j-9", queue: "orders" })];
    const restored = restoreSession(save(), later);

    expect(isSameDump(save(), later)).toBe(false);
    expect(restored.sameDump).toBe(false);
    expect(payloadText(restored.edits, "j-1", "{}")).toBe('{"fixed":true}');
    // j-3's retry flag and j-2's override have no job any more.
    expect(restored.dropped).toBe(2);
    expect(restored.selectedJobId).toBeNull();
  });

  it("drops filter values the dump has no option for", () => {
    const session = save({ filter: { ...emptyFilter, queue: "billing", errorClass: "TimeoutError", minAttempts: 2 } });
    const restored = restoreSession(session, jobs.slice(0, 2));

    expect(restored.filter).toEqual({ ...emptyFilter, queue: null, errorClass: "TimeoutError", minAttempts: 2 });
  });

  it("keeps the sort", () => {
    expect(restoreSession(save({ sort: { key: "failedAt", direction: "desc" } }), jobs).sort).toEqual({
      key: "failedAt",
      direction: "desc",
    });
  });
});
