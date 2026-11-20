import { describe, expect, it } from "vitest";

import { editPayload, noEdits, setIncluded } from "../src/edits";
import { emptyFilter } from "../src/filters";
import { markPoison, noOverrides } from "../src/poison";
import { serializeSession } from "../src/session/serialize";
import { keysToPrune, recentFirst, summarizeSession, type SessionSummary } from "../src/session/store";
import { dumpOrder } from "../src/sorting";
import { makeJob } from "./job-factory";

function summary(key: string, savedAt: string): SessionSummary {
  return { key, source: `${key}.json`, savedAt, jobCount: 1, edited: 0, included: 0, overrides: 0 };
}

describe("summarizeSession", () => {
  it("counts edits, retry flags, and overrides", () => {
    let edits = editPayload(noEdits, "a", "{}", "[]");
    edits = setIncluded(edits, ["a", "b"], true);
    const session = serializeSession({
      source: "orders-dlq.json",
      jobs: [makeJob({ id: "a" }), makeJob({ id: "b" })],
      filter: emptyFilter,
      sort: dumpOrder,
      selectedGroupId: null,
      selectedJobId: null,
      edits,
      overrides: markPoison(noOverrides, "b", "clear"),
      savedAt: new Date("2026-11-19T20:00:00Z"),
    });

    expect(summarizeSession(session)).toEqual({
      key: session.fingerprint,
      source: "orders-dlq.json",
      savedAt: "2026-11-19T20:00:00.000Z",
      jobCount: 2,
      edited: 1,
      included: 2,
      overrides: 1,
    });
  });
});

describe("recentFirst", () => {
  it("puts the newest session first", () => {
    const list = [summary("old", "2026-11-01T10:00:00.000Z"), summary("new", "2026-11-19T10:00:00.000Z")];

    expect(recentFirst(list).map((item) => item.key)).toEqual(["new", "old"]);
  });
});

describe("keysToPrune", () => {
  const list = ["a", "b", "c", "d"].map((key, index) => summary(key, `2026-11-1${index}T10:00:00.000Z`));

  it("drops the oldest sessions beyond the limit", () => {
    expect(keysToPrune(list, 2).sort()).toEqual(["a", "b"]);
  });

  it("drops nothing under the limit", () => {
    expect(keysToPrune(list, 10)).toEqual([]);
  });
});
