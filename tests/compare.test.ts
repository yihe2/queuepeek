import { describe, expect, it } from "vitest";

import { compareDumps } from "../src/compare";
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
