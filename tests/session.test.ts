import { describe, expect, it } from "vitest";

import { editPayload, noEdits, setIncluded } from "../src/edits";
import { emptyFilter } from "../src/filters";
import { markPoison, noOverrides } from "../src/poison";
import { dumpFingerprint, serializeSession, type SessionInput } from "../src/session/serialize";
import { dumpOrder } from "../src/sorting";
import { makeJob } from "./job-factory";

const jobs = ["s-1", "s-2", "s-3"].map((id) => makeJob({ id }));

function input(overrides: Partial<SessionInput> = {}): SessionInput {
  return {
    source: "orders-dlq.json",
    jobs,
    filter: emptyFilter,
    sort: dumpOrder,
    selectedGroupId: null,
    selectedJobId: null,
    edits: noEdits,
    overrides: noOverrides,
    savedAt: new Date("2026-11-17T20:15:00Z"),
    ...overrides,
  };
}

describe("dumpFingerprint", () => {
  it("is stable for the same jobs", () => {
    expect(dumpFingerprint(jobs)).toBe(dumpFingerprint([...jobs]));
    expect(dumpFingerprint(jobs)).toMatch(/^3-[0-9a-f]{8}$/);
  });

  it("changes when jobs are added, removed, or reordered", () => {
    const base = dumpFingerprint(jobs);

    expect(dumpFingerprint(jobs.slice(0, 2))).not.toBe(base);
    expect(dumpFingerprint([...jobs].reverse())).not.toBe(base);
  });
});

describe("serializeSession", () => {
  it("records the dump identity and time", () => {
    expect(serializeSession(input())).toMatchObject({
      format: "queuepeek-session",
      version: 1,
      source: "orders-dlq.json",
      fingerprint: dumpFingerprint(jobs),
      jobCount: 3,
      savedAt: "2026-11-17T20:15:00.000Z",
    });
  });

  it("stores view state", () => {
    const session = serializeSession(
      input({
        filter: { ...emptyFilter, queue: "orders", text: "ord_" },
        sort: { key: "attempts", direction: "desc" },
        selectedGroupId: "g-0badc0de",
        selectedJobId: "s-2",
      }),
    );

    expect(session.filter).toEqual({ ...emptyFilter, queue: "orders", text: "ord_" });
    expect(session.sort).toEqual({ key: "attempts", direction: "desc" });
    expect(session.selectedJobId).toBe("s-2");
  });

  it("stores edits, retry flags, and poison overrides as plain lists", () => {
    let edits = editPayload(noEdits, "s-1", '{"fixed":true}', "{}");
    edits = setIncluded(edits, ["s-1", "s-3"], true);
    const session = serializeSession(input({ edits, overrides: markPoison(noOverrides, "s-2", "clear") }));

    expect(session.edits).toEqual([
      { id: "s-1", text: '{"fixed":true}', included: true },
      { id: "s-3", text: null, included: true },
    ]);
    expect(session.overrides).toEqual([{ id: "s-2", mark: "clear" }]);
  });

  it("never stores payloads that were not edited", () => {
    const session = serializeSession(input({ jobs: [makeJob({ id: "secret", payloadText: '{"card":"4242"}' })] }));

    expect(JSON.stringify(session)).not.toContain("4242");
  });
});
