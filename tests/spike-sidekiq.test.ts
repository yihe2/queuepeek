import { describe, expect, it } from "vitest";

import { editPayload, noEdits } from "../src/edits";
import { sidekiqRetryHashes } from "../src/export/spike-sidekiq";
import { makeJob } from "./job-factory";

const now = new Date("2026-12-15T22:00:00Z");

const plain = makeJob({
  id: "abc",
  producer: "sidekiq",
  payload: { class: "OrderSyncWorker", args: [41] },
  payloadText: '{"class":"OrderSyncWorker","args":[41]}',
  raw: { class: "OrderSyncWorker", args: [41], queue: "default", jid: "abc", retry_count: 4, error_class: "Timeout" },
});

const activeJob = makeJob({
  id: "def",
  producer: "sidekiq",
  payload: { class: "OrderSyncJob", args: [{ order_id: 7 }] },
  payloadText: '{"class":"OrderSyncJob","args":[{"order_id":7}]}',
  raw: {
    class: "ActiveJob::QueueAdapters::SidekiqAdapter::JobWrapper",
    wrapped: "OrderSyncJob",
    args: [{ job_class: "OrderSyncJob", job_id: "aj-1", arguments: [{ order_id: 7 }] }],
    queue: "default",
    jid: "def",
    error_class: "Timeout",
  },
});

describe("spike: sidekiq retry hashes", () => {
  it("drops the failure keys and gives the job a new jid", () => {
    const [hash] = sidekiqRetryHashes([plain], noEdits, now);

    expect(hash).toMatchObject({ class: "OrderSyncWorker", args: [41], queue: "default", enqueued_at: now.getTime() / 1000 });
    expect(hash).not.toHaveProperty("retry_count");
    expect(hash).not.toHaveProperty("error_class");
    expect(hash.jid).toMatch(/^[0-9a-f]{24}$/);
    expect(hash.jid).not.toBe("abc");
  });

  it("puts edited arguments back inside the ActiveJob wrapper", () => {
    const edits = editPayload(noEdits, "def", '{"class":"OrderSyncJob","args":[{"order_id":8}]}', "{}");
    const [hash] = sidekiqRetryHashes([activeJob], edits, now);

    expect(hash.args).toEqual([{ job_class: "OrderSyncJob", job_id: "aj-1", arguments: [{ order_id: 8 }] }]);
  });
});
