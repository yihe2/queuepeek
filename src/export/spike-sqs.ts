// SPIKE: two SQS-shaped retry files, to see which (if either) is worth keeping.
// No AWS SDK: these only build JSON for the AWS CLI to read.
import { isRecord } from "../detect";
import { getEdit, type Edits } from "../edits";
import type { Job } from "../types";

/** `aws sqs start-message-move-task --cli-input-json file://...` */
export type MoveTaskRequest = {
  SourceArn: string;
  DestinationArn?: string;
  MaxNumberOfMessagesPerSecond: number;
};

function sourceArn(job: Job): string {
  const attributes = job.raw.Attributes;
  return isRecord(attributes) && typeof attributes.DeadLetterQueueSourceArn === "string"
    ? attributes.DeadLetterQueueSourceArn
    : "";
}

/**
 * The move task redrives the whole DLQ. The jobs are only used to guess the destination,
 * which is omitted (back to each message's source queue) when they disagree.
 */
export function moveTaskRequest(dlqArn: string, jobs: Job[], perSecond = 10): MoveTaskRequest {
  const destinations = new Set(jobs.map(sourceArn).filter((arn) => arn !== ""));
  const request: MoveTaskRequest = { SourceArn: dlqArn, MaxNumberOfMessagesPerSecond: perSecond };
  if (destinations.size === 1) {
    request.DestinationArn = [...destinations][0];
  }
  return request;
}

/** `aws sqs send-message-batch --queue-url ... --entries file://...` takes up to 10 of these. */
export type BatchEntry = {
  Id: string;
  MessageBody: string;
};

export function sendMessageBatches(jobs: Job[], edits: Edits): BatchEntry[][] {
  const entries = jobs.map((job, index) => ({
    Id: `m${index}`,
    MessageBody: getEdit(edits, job.id).text ?? job.payloadText,
  }));
  const batches: BatchEntry[][] = [];
  for (let start = 0; start < entries.length; start += 10) {
    batches.push(entries.slice(start, start + 10));
  }
  return batches;
}
