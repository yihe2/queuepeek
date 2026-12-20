import { describe, expect, it } from "vitest";

import { editPayload, noEdits } from "../src/edits";
import { ExportError } from "../src/export/files";
import { buildSqsBatches, MAX_BATCH_BYTES } from "../src/export/sqs-batch";
import type { Job } from "../src/types";
import { makeJob } from "./job-factory";

const at = new Date("2026-12-17T20:00:00Z");

const sqsJob = (id: string, overrides: Partial<Job> = {}) =>
  makeJob({
    id,
    producer: "sqs",
    queue: "orders",
    payload: { order: id },
    payloadText: `{"order":"${id}"}`,
    raw: { MessageId: id, Attributes: {} },
    ...overrides,
  });

const entries = (file: ReturnType<typeof buildSqsBatches>) => file.queues.flatMap((queue) => queue.batches.flat());

describe("buildSqsBatches", () => {
  it("wraps the batches with source and time", () => {
    const file = buildSqsBatches("orders-dlq.json", [sqsJob("a")], noEdits, at);

    expect(file).toMatchObject({
      format: "queuepeek-sqs-batches",
      version: 1,
      source: "orders-dlq.json",
      exportedAt: "2026-12-17T20:00:00.000Z",
      count: 1,
    });
    expect(file.queues).toEqual([{ queue: "orders", count: 1, batches: [[{ Id: "a", MessageBody: '{"order":"a"}' }]] }]);
  });

  it("chunks into batches of at most ten", () => {
    const jobs = Array.from({ length: 23 }, (_, i) => sqsJob(`j${i}`));

    expect(buildSqsBatches("d", jobs, noEdits, at).queues[0].batches.map((batch) => batch.length)).toEqual([10, 10, 3]);
  });

  it("starts a new batch before the bodies pass 256 KiB", () => {
    const big = "x".repeat(100_000);
    const jobs = ["a", "b", "c"].map((id) => sqsJob(id, { payload: big, payloadText: big }));

    expect(buildSqsBatches("d", jobs, noEdits, at).queues[0].batches.map((batch) => batch.length)).toEqual([2, 1]);
  });

  it("refuses a body SQS would reject", () => {
    const huge = "x".repeat(MAX_BATCH_BYTES + 1);

    expect(() => buildSqsBatches("d", [sqsJob("a", { payload: huge, payloadText: huge })], noEdits, at)).toThrow(ExportError);
  });

  it("refuses broken edits like the retry file", () => {
    const edits = editPayload(noEdits, "a", '{"order": ', "{}");

    expect(() => buildSqsBatches("d", [sqsJob("a")], edits, at)).toThrow(ExportError);
  });

  it("sends edited JSON compact", () => {
    const edits = editPayload(noEdits, "a", '{\n  "order": "a2"\n}', "{}");

    expect(entries(buildSqsBatches("d", [sqsJob("a")], edits, at))[0].MessageBody).toBe('{"order":"a2"}');
  });

  it("sends the original body byte for byte when not edited", () => {
    const job = sqsJob("a", { payloadText: '{ "order" : "a" }' });

    expect(entries(buildSqsBatches("d", [job], noEdits, at))[0].MessageBody).toBe('{ "order" : "a" }');
  });

  it("makes entry ids valid and unique", () => {
    const jobs = [sqsJob("5f1c:2a9e"), sqsJob("5f1c/2a9e")];

    expect(entries(buildSqsBatches("d", jobs, noEdits, at)).map((entry) => entry.Id)).toEqual(["5f1c_2a9e", "5f1c_2a9e_1"]);
  });

  it("groups batches by source queue", () => {
    const jobs = [sqsJob("a"), sqsJob("b", { queue: "billing" }), sqsJob("c")];

    expect(buildSqsBatches("d", jobs, noEdits, at).queues.map((queue) => [queue.queue, queue.count])).toEqual([
      ["orders", 2],
      ["billing", 1],
    ]);
  });

  describe("SNS deliveries", () => {
    const envelope = {
      Type: "Notification",
      MessageId: "sns-1",
      TopicArn: "arn:aws:sns:ca-central-1:000000000000:refunds",
      Message: '{"refund":"r-1","amount":500}',
    };
    const snsJob = sqsJob("s", { payload: { refund: "r-1", amount: 500 }, payloadText: JSON.stringify(envelope) });

    it("send the original envelope when not edited", () => {
      expect(entries(buildSqsBatches("d", [snsJob], noEdits, at))[0].MessageBody).toBe(JSON.stringify(envelope));
    });

    it("put an edited message back inside the envelope", () => {
      const edits = editPayload(noEdits, "s", '{\n  "refund": "r-1",\n  "amount": 450\n}', "{}");
      const body = JSON.parse(entries(buildSqsBatches("d", [snsJob], edits, at))[0].MessageBody);

      expect(body).toEqual({ ...envelope, Message: '{"refund":"r-1","amount":450}' });
    });
  });

  it("does not mistake a body with a Type field for an SNS envelope", () => {
    const job = sqsJob("t", { payload: { Type: "order" }, payloadText: '{"Type":"order"}' });
    const edits = editPayload(noEdits, "t", '{"Type":"order","n":2}', "{}");

    expect(entries(buildSqsBatches("d", [job], edits, at))[0].MessageBody).toBe('{"Type":"order","n":2}');
  });

  it("keeps the FIFO group and sets a fresh deduplication id", () => {
    const job = sqsJob("a", { raw: { MessageId: "a", Attributes: { MessageGroupId: "customer-7" } } });

    expect(entries(buildSqsBatches("d", [job], noEdits, at))[0]).toMatchObject({
      MessageGroupId: "customer-7",
      MessageDeduplicationId: "a-retry",
    });
  });
});
