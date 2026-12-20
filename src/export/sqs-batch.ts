import { isRecord } from "../detect";
import { getEdit, type Edits } from "../edits";
import type { Job } from "../types";
import { assertRetryable, ExportError } from "./files";

export const SQS_BATCH_FORMAT = "queuepeek-sqs-batches";
export const SQS_BATCH_VERSION = 1;

/** SendMessageBatch limits: at most 10 entries, and 256 KiB of bodies per call and per message. */
export const MAX_ENTRIES = 10;
export const MAX_BATCH_BYTES = 262_144;

/** One entry of `aws sqs send-message-batch --entries`. Field names are the API's. */
export type SqsBatchEntry = {
  Id: string;
  MessageBody: string;
  MessageGroupId?: string;
  MessageDeduplicationId?: string;
};

export type SqsQueueBatches = {
  /** Source queue name as read from the dump; the queue URL is not in the dump and must be supplied. */
  queue: string;
  count: number;
  batches: SqsBatchEntry[][];
};

export type SqsBatchFile = {
  format: typeof SQS_BATCH_FORMAT;
  version: typeof SQS_BATCH_VERSION;
  source: string;
  exportedAt: string;
  count: number;
  queues: SqsQueueBatches[];
};

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Entry ids allow only letters, digits, `-` and `_`, up to 80 characters. */
function entryId(job: Job, used: Set<string>): string {
  const base = job.id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 72) || "m";
  let id = base;
  for (let n = 1; used.has(id); n += 1) {
    id = `${base}_${n}`;
  }
  used.add(id);
  return id;
}

function snsEnvelope(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && parsed.Type === "Notification" && typeof parsed.Message === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Edits come from the pretty-printed editor; JSON bodies are sent compact, like the producer sent them.
 * For SNS deliveries the editor shows the inner message, so an edit goes back inside the original
 * envelope: the consumer still expects `{"Type":"Notification","Message":"..."}`.
 */
function messageBody(job: Job, edits: Edits): string {
  const text = getEdit(edits, job.id).text;
  if (text === null) {
    return job.payloadText;
  }
  if (typeof job.payload === "string" || job.payload === undefined) {
    return text;
  }
  const body = JSON.stringify(JSON.parse(text));
  const envelope = snsEnvelope(job.payloadText);
  return envelope ? JSON.stringify({ ...envelope, Message: body }) : body;
}

function attribute(job: Job, key: string): string {
  const attributes = job.raw.Attributes;
  const value = isRecord(attributes) ? attributes[key] : undefined;
  return typeof value === "string" ? value : "";
}

function toEntry(job: Job, edits: Edits, used: Set<string>): SqsBatchEntry {
  const entry: SqsBatchEntry = { Id: entryId(job, used), MessageBody: messageBody(job, edits) };
  // FIFO queues require a group. A fresh deduplication id per retry keeps SQS from dropping
  // the message as a duplicate of the original send.
  const group = attribute(job, "MessageGroupId");
  if (group !== "") {
    entry.MessageGroupId = group;
    entry.MessageDeduplicationId = `${entry.Id}-retry`.slice(0, 128);
  }
  return entry;
}

function chunk(entries: SqsBatchEntry[]): SqsBatchEntry[][] {
  const batches: SqsBatchEntry[][] = [];
  let current: SqsBatchEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    const size = byteLength(entry.MessageBody);
    if (current.length === MAX_ENTRIES || (current.length > 0 && bytes + size > MAX_BATCH_BYTES)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(entry);
    bytes += size;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * The retry batch as `send-message-batch` input, one group of batches per source queue.
 * Refuses the same broken edits as the retry file, plus bodies SQS would reject for size.
 */
export function buildSqsBatches(source: string, jobs: Job[], edits: Edits, exportedAt: Date): SqsBatchFile {
  assertRetryable(jobs, edits);

  const used = new Set<string>();
  const byQueue = new Map<string, SqsBatchEntry[]>();
  const oversize: string[] = [];
  for (const job of jobs) {
    const entry = toEntry(job, edits, used);
    if (byteLength(entry.MessageBody) > MAX_BATCH_BYTES) {
      oversize.push(job.id);
    }
    const queue = job.queue || "(no queue)";
    byQueue.set(queue, [...(byQueue.get(queue) ?? []), entry]);
  }
  if (oversize.length > 0) {
    throw new ExportError(
      `${oversize.length === 1 ? "1 message is" : `${oversize.length} messages are`} over the 256 KiB SQS limit: ${oversize.join(", ")}.`,
      oversize,
    );
  }

  return {
    format: SQS_BATCH_FORMAT,
    version: SQS_BATCH_VERSION,
    source,
    exportedAt: exportedAt.toISOString(),
    count: jobs.length,
    queues: [...byQueue].map(([queue, entries]) => ({ queue, count: entries.length, batches: chunk(entries) })),
  };
}
