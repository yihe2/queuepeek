import { describe, expect, it } from "vitest";

import { compareDumps, deltaTotals, groupDeltas, isUnchanged, payloadKey } from "../src/compare";
import type { Job } from "../src/types";
import { makeJob } from "./job-factory";

const ids = (jobs: { id: string }[]) => jobs.map((job) => job.id);

/** Distinct payload per id, so only the id can match. */
const job = (id: string, overrides: Partial<Job> = {}) =>
  makeJob({ id, payload: { ref: id }, payloadText: `{"ref":"${id}"}`, ...overrides });

describe("compareDumps", () => {
  const before = [job("a"), job("b"), job("c")];
  const after = [job("b", { attempts: 4 }), job("c"), job("d")];

  it("splits jobs into new, gone, and still failing by id", () => {
    const delta = compareDumps(before, after);

    expect(ids(delta.added)).toEqual(["d"]);
    expect(ids(delta.gone)).toEqual(["a"]);
    expect(delta.still.map((match) => match.after.id)).toEqual(["b", "c"]);
  });

  it("pairs each still-failing job with both copies", () => {
    const [first] = compareDumps(before, after).still;

    expect(first.before.attempts).toBe(1);
    expect(first.after.attempts).toBe(4);
  });

  it("keeps the order of the later dump for new and still-failing jobs", () => {
    const delta = compareDumps(before, [job("z"), job("c"), job("y"), job("b")]);

    expect(ids(delta.added)).toEqual(["z", "y"]);
    expect(delta.still.map((match) => match.after.id)).toEqual(["c", "b"]);
  });

  it("reports everything as gone when the later dump is empty", () => {
    expect(compareDumps(before, [])).toEqual({ added: [], gone: before, still: [] });
  });

  it("reports everything as new when the earlier dump is empty", () => {
    expect(compareDumps([], after)).toEqual({ added: after, gone: [], still: [] });
  });

  it("is read-only: neither dump nor any job is modified", () => {
    const left = [job("a"), job("b")];
    const right = [job("b", { attempts: 9 }), job("n")];
    const snapshot = JSON.stringify([left, right]);

    compareDumps(left, right);

    expect(JSON.stringify([left, right])).toBe(snapshot);
  });

  it("hands back the same job objects rather than copies", () => {
    const left = [job("a")];
    const right = [job("a")];

    const [match] = compareDumps(left, right).still;

    expect(match.before).toBe(left[0]);
    expect(match.after).toBe(right[0]);
  });

  it("swapping the dumps swaps new and gone", () => {
    const forward = compareDumps(before, after);
    const back = compareDumps(after, before);

    expect(ids(back.added)).toEqual(ids(forward.gone));
    expect(ids(back.gone)).toEqual(ids(forward.added));
  });
});

describe("redriven jobs", () => {
  const order = (id: string, orderId: number, queue = "orders") =>
    makeJob({ id, queue, payload: { orderId, amount: 10 }, payloadText: `{"orderId":${orderId},"amount":10}` });

  it("match by payload when the id changed", () => {
    const delta = compareDumps([order("m-1", 1)], [order("m-9", 1)]);

    expect(delta.added).toEqual([]);
    expect(delta.gone).toEqual([]);
    expect(delta.still).toHaveLength(1);
    expect(delta.still[0]).toMatchObject({ by: "payload" });
    expect(delta.still[0].before.id).toBe("m-1");
  });

  it("prefer an id match over a payload match", () => {
    const delta = compareDumps([order("m-1", 1), order("m-2", 1)], [order("m-2", 1)]);

    expect(delta.still.map((match) => [match.before.id, match.by])).toEqual([["m-2", "id"]]);
    expect(ids(delta.gone)).toEqual(["m-1"]);
  });

  it("pair copies of the same payload one to one", () => {
    const delta = compareDumps([order("m-1", 1), order("m-2", 1)], [order("n-1", 1), order("n-2", 1), order("n-3", 1)]);

    expect(delta.still.map((match) => match.before.id)).toEqual(["m-1", "m-2"]);
    expect(ids(delta.added)).toEqual(["n-3"]);
  });

  it("do not match across queues", () => {
    const delta = compareDumps([order("m-1", 1, "orders")], [order("m-9", 1, "billing")]);

    expect(ids(delta.gone)).toEqual(["m-1"]);
    expect(ids(delta.added)).toEqual(["m-9"]);
  });

  it("do not match different payloads", () => {
    expect(compareDumps([order("m-1", 1)], [order("m-9", 2)]).still).toEqual([]);
  });
});

describe("delta summaries", () => {
  const timeout = { errorClass: "TimeoutError", errorMessage: "gateway timeout after 30s" };
  const smtp = { errorClass: "SMTPError", errorMessage: "connection refused" };

  const before = [job("t-1", timeout), job("t-2", timeout), job("s-1", smtp)];
  const after = [
    job("t-1", { ...timeout, errorMessage: "gateway timeout after 45s" }),
    job("t-3", timeout),
    job("t-4", timeout),
    job("s-1", { errorClass: "TimeoutError", errorMessage: "gateway timeout after 30s" }),
  ];
  const delta = compareDumps(before, after);

  it("totals add up to both dumps", () => {
    expect(deltaTotals(delta)).toEqual({ before: 3, after: 4, added: 2, gone: 1, still: 2, redriven: 0 });
  });

  it("counts redriven matches", () => {
    const moved = compareDumps([job("x-1")], [makeJob({ id: "x-2", payload: { ref: "x-1" }, payloadText: '{"ref":"x-1"}' })]);

    expect(deltaTotals(moved)).toMatchObject({ still: 1, redriven: 1 });
  });

  it("groups by error with masked numbers, like the sidebar", () => {
    const rows = groupDeltas(delta);

    expect(rows.map((row) => [row.errorClass, row.before, row.after, row.added, row.gone, row.still])).toEqual([
      ["TimeoutError", 2, 4, 2, 1, 2],
      ["SMTPError", 1, 0, 0, 0, 0],
    ]);
  });

  it("counts a job whose error changed under its latest error", () => {
    const smtpRow = groupDeltas(delta).find((row) => row.errorClass === "SMTPError");

    expect(smtpRow).toMatchObject({ before: 1, after: 0, still: 0 });
  });

  it("is empty for two empty dumps", () => {
    expect(groupDeltas(compareDumps([], []))).toEqual([]);
  });
});

describe("edge cases", () => {
  it("pairs duplicate ids in order instead of dropping the extra copy", () => {
    const left = [job("d", { attempts: 1 }), job("d", { attempts: 2 })];
    const right = [job("d", { attempts: 3 }), job("d", { attempts: 4 })];

    const delta = compareDumps(left, right);

    expect(delta.still.map((match) => [match.before.attempts, match.after.attempts, match.by])).toEqual([
      [1, 3, "id"],
      [2, 4, "id"],
    ]);
    expect(delta.gone).toEqual([]);
  });

  it("reports the spare copy of a duplicate id as gone", () => {
    const delta = compareDumps([job("d"), job("d", { payload: "x", payloadText: "x" })], [job("d")]);

    expect(delta.still).toHaveLength(1);
    expect(delta.gone).toHaveLength(1);
  });

  it("finds nothing changed when a dump is compared with itself", () => {
    const dump = [job("a"), job("b"), job("a")];
    const totals = deltaTotals(compareDumps(dump, dump));

    expect(totals).toMatchObject({ added: 0, gone: 0, still: 3 });
    expect(isUnchanged(totals)).toBe(true);
  });

  it("does not call a redrive unchanged", () => {
    const totals = deltaTotals(compareDumps([job("a")], [makeJob({ id: "b", payload: { ref: "a" }, payloadText: '{"ref":"a"}' })]));

    expect(isUnchanged(totals)).toBe(false);
  });

  it("matches across producers by payload only", () => {
    const sqs = makeJob({ id: "m-1", producer: "sqs", payload: { orderId: 1 }, payloadText: '{"orderId":1}' });
    const generic = makeJob({ id: "job-1", producer: "generic", payload: { orderId: 1 }, payloadText: '{"orderId":1}' });

    expect(compareDumps([sqs], [generic]).still.map((match) => match.by)).toEqual(["payload"]);
  });

  it("treats two empty dumps as unchanged", () => {
    expect(isUnchanged(deltaTotals(compareDumps([], [])))).toBe(true);
  });
});

describe("payloadKey", () => {
  it("ignores key order and whitespace in JSON payloads", () => {
    const a = makeJob({ payload: { a: 1, b: [1, { c: 2, d: 3 }] }, payloadText: '{"a":1,"b":[1,{"c":2,"d":3}]}' });
    const b = makeJob({ payload: { b: [1, { d: 3, c: 2 }], a: 1 }, payloadText: '{ "b": [1, {"d": 3, "c": 2}], "a": 1 }' });

    expect(payloadKey(a)).toBe(payloadKey(b));
  });

  it("compares plain-text payloads trimmed", () => {
    const a = makeJob({ payload: "charge 7", payloadText: "charge 7\n" });
    const b = makeJob({ payload: "charge 7", payloadText: "charge 7" });

    expect(payloadKey(a)).toBe(payloadKey(b));
  });
});
