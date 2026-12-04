import { describe, expect, it } from "vitest";

import { MixedDumpError } from "../src/detect";
import { readDump } from "../src/read-dump";

describe("readDump", () => {
  it("turns JSONL text into jobs and keeps line issues", () => {
    const text = ['{"id":"a","queue":"orders","payload":{"n":1},"error":"Boom"}', "not json", ""].join("\n");
    const dump = readDump("d.jsonl", text);

    expect(dump.producer).toBe("generic");
    expect(dump.jobs.map((job) => job.id)).toEqual(["a"]);
    expect(dump.issues).toHaveLength(1);
  });

  it("refuses a dump that mixes producers", () => {
    const text = JSON.stringify([
      { id: "a", payload: {}, error: "Boom" },
      { MessageId: "m-1", Body: "{}" },
    ]);

    expect(() => readDump("d.json", text)).toThrow(MixedDumpError);
  });
});
