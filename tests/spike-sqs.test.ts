import { describe, expect, it } from "vitest";

import { editPayload, noEdits } from "../src/edits";
import { moveTaskRequest, sendMessageBatches } from "../src/export/spike-sqs";
import { makeJob } from "./job-factory";

const source = "arn:aws:sqs:ca-central-1:000000000000:orders";
const dlq = "arn:aws:sqs:ca-central-1:000000000000:orders-dlq";

const sqsJob = (id: string, arn = source) =>
  makeJob({ id, producer: "sqs", payloadText: `{"order":"${id}"}`, raw: { Attributes: { DeadLetterQueueSourceArn: arn } } });

describe("spike: move task", () => {
  it("points the DLQ back at the one source queue", () => {
    expect(moveTaskRequest(dlq, [sqsJob("a"), sqsJob("b")])).toEqual({
      SourceArn: dlq,
      DestinationArn: source,
      MaxNumberOfMessagesPerSecond: 10,
    });
  });

  it("leaves the destination out when sources differ", () => {
    expect(moveTaskRequest(dlq, [sqsJob("a"), sqsJob("b", `${source}-eu`)])).not.toHaveProperty("DestinationArn");
  });
});

describe("spike: send-message-batch", () => {
  it("chunks into batches of ten", () => {
    const jobs = Array.from({ length: 23 }, (_, i) => sqsJob(`j${i}`));

    expect(sendMessageBatches(jobs, noEdits).map((batch) => batch.length)).toEqual([10, 10, 3]);
  });

  it("sends the edited body when there is one", () => {
    const edits = editPayload(noEdits, "a", '{"order":"a2"}', '{"order":"a"}');

    expect(sendMessageBatches([sqsJob("a")], edits)[0][0]).toEqual({ Id: "m0", MessageBody: '{"order":"a2"}' });
  });
});
