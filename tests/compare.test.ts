import { describe, expect, it } from "vitest";

import { compareDumps, payloadKey } from "../src/compare";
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
