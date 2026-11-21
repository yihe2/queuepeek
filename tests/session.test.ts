import { describe, expect, it } from "vitest";

import { editPayload, noEdits, setIncluded } from "../src/edits";
import { emptyFilter } from "../src/filters";
import { markPoison, noOverrides } from "../src/poison";
import {
  dumpFingerprint,
  parseSession,
  parseSessionText,
  serializeSession,
  SessionError,
  type SessionInput,
} from "../src/session/serialize";
import { restoreSession } from "../src/session/restore";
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

describe("parseSession", () => {
  const good = () => JSON.parse(JSON.stringify(serializeSession(input())));

  it("accepts what serializeSession writes", () => {
    expect(parseSession(good())).toEqual(serializeSession(input()));
  });

  it("rejects files that are not sessions", () => {
    expect(() => parseSession({ format: "queuepeek-export", version: 1 })).toThrow("Not a Queuepeek session file.");
    expect(() => parseSession([])).toThrow(SessionError);
    expect(() => parseSession(null)).toThrow(SessionError);
  });

  it("rejects sessions from a newer version", () => {
    expect(() => parseSession({ ...good(), version: 2 })).toThrow(/newer than this Queuepeek/);
  });

  it("names the broken field", () => {
    expect(() => parseSession({ ...good(), fingerprint: 42 })).toThrow(/fingerprint/);
    expect(() => parseSession({ ...good(), savedAt: "yesterday" })).toThrow(/savedAt/);
    expect(() => parseSession({ ...good(), filter: { ...good().filter, minAttempts: -1 } })).toThrow(/filter/);
    expect(() => parseSession({ ...good(), sort: { key: "payload", direction: "asc" } })).toThrow(/sort/);
    expect(() => parseSession({ ...good(), edits: [{ id: "s-1", text: 5, included: true }] })).toThrow(/edits\[0\]/);
    expect(() => parseSession({ ...good(), overrides: [{ id: "s-1", mark: "maybe" }] })).toThrow(/overrides\[0\]/);
  });

  it("drops unknown extra fields", () => {
    expect(parseSession({ ...good(), note: "hello" })).not.toHaveProperty("note");
  });
});

describe("session file round trip", () => {
  it("restores the same edits, flags, overrides, and view after going through a file", () => {
    let edits = editPayload(noEdits, "s-2", '{\n  "fixed": "yes \\u2713"\n}', "{}");
    edits = setIncluded(edits, ["s-2", "s-3"], true);
    const overrides = markPoison(markPoison(noOverrides, "s-1", "poison"), "s-3", "clear");
    const original = serializeSession(
      input({
        edits,
        overrides,
        filter: { ...emptyFilter, minAttempts: 2, text: "fixed" },
        sort: { key: "queue", direction: "asc" },
        selectedJobId: "s-2",
      }),
    );

    const restored = restoreSession(parseSessionText(JSON.stringify(original, null, 2)), jobs);

    expect(restored.sameDump).toBe(true);
    expect(restored.dropped).toBe(0);
    expect([...restored.edits]).toEqual([...edits]);
    expect([...restored.overrides]).toEqual([...overrides]);
    expect(restored.filter).toEqual({ ...emptyFilter, minAttempts: 2, text: "fixed" });
    expect(restored.sort).toEqual({ key: "queue", direction: "asc" });
    expect(restored.selectedJobId).toBe("s-2");
  });

  it("serializes a restored session to the same content", () => {
    const edits = setIncluded(editPayload(noEdits, "s-1", "[]", "{}"), ["s-1"], true);
    const first = serializeSession(input({ edits }));
    const restored = restoreSession(parseSessionText(JSON.stringify(first)), jobs);
    const second = serializeSession(input({ edits: restored.edits, overrides: restored.overrides }));

    expect(second).toEqual(first);
  });
});

describe("parseSessionText", () => {
  it("reports broken JSON", () => {
    expect(() => parseSessionText('{"format": "queuepeek-session",')).toThrow("Session file is not valid JSON.");
  });

  it("reports truncated but valid JSON as corrupt", () => {
    expect(() => parseSessionText('{"format":"queuepeek-session","version":1}')).toThrow(/source/);
  });
});
