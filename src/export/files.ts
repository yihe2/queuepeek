import { checkPayload, getEdit, type Edits } from "../edits";
import { redactValue } from "../redact";
import type { Job, Producer } from "../types";
import { vendorIds, type VendorIds } from "./vendor";

export const EXPORT_FORMAT = "queuepeek-export";
export const EXPORT_VERSION = 1;

/**
 * `retry` is what to send back to the queue, with edits applied. `poison` and `leftover`
 * describe what stays in the DLQ, so they always carry the payload exactly as dumped.
 */
export type ExportKind = "retry" | "poison" | "leftover";

export type ExportRecord = {
  id: string;
  queue: string;
  producer: Producer;
  payload: unknown;
  edited: boolean;
  attempts: number;
  errorClass: string;
  errorMessage: string;
  failedAt: string;
  vendor: VendorIds;
};

export type ExportFile = {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  kind: ExportKind;
  /** File name of the dump the jobs came from. */
  source: string;
  exportedAt: string;
  /** True when secret fields were replaced; such a file cannot be replayed as-is. */
  redacted: boolean;
  count: number;
  records: ExportRecord[];
};

export type ExportOptions = {
  /** Scrub secret fields from poison and leftover payloads. Ignored for retry. */
  redact?: boolean;
};

/** Thrown instead of writing a file that would retry a payload the operator left broken. */
export class ExportError extends Error {
  readonly jobIds: string[];

  constructor(message: string, jobIds: string[]) {
    super(message);
    this.name = "ExportError";
    this.jobIds = jobIds;
  }
}

function originalPayload(job: Job): unknown {
  return job.payload === undefined ? job.payloadText : job.payload;
}

/** Edited text is parsed back to JSON when the payload arrived as JSON; plain-text payloads stay text. */
function editedPayload(job: Job, text: string): unknown {
  if (typeof job.payload === "string" || job.payload === undefined) {
    return text;
  }
  return JSON.parse(text);
}

function toRecord(job: Job, text: string | null, redact: boolean): ExportRecord {
  const payload = text === null ? originalPayload(job) : editedPayload(job, text);
  return {
    id: job.id,
    queue: job.queue,
    producer: job.producer,
    payload: redact ? redactValue(payload).value : payload,
    edited: text !== null,
    attempts: job.attempts,
    errorClass: job.errorClass,
    errorMessage: job.errorMessage,
    failedAt: job.failedAt,
    vendor: vendorIds(job),
  };
}

/** Shared by every retry-shaped file, so none of them can carry a payload the operator left broken. */
export function assertRetryable(jobs: Job[], edits: Edits): void {
  const invalid = jobs.filter((job) => {
    const { text } = getEdit(edits, job.id);
    return text !== null && !checkPayload(job, text).ok;
  });
  if (invalid.length === 0) {
    return;
  }
  const ids = invalid.map((job) => job.id);
  throw new ExportError(
    `${ids.length === 1 ? "1 job has" : `${ids.length} jobs have`} an edited payload that is not valid JSON: ${ids.join(", ")}.`,
    ids,
  );
}

/**
 * A retry file is never redacted: replaying it would send "[redacted]" to the consumer
 * in place of the real password or token.
 */
export function buildExport(
  kind: ExportKind,
  source: string,
  jobs: Job[],
  edits: Edits,
  exportedAt: Date,
  options: ExportOptions = {},
): ExportFile {
  if (kind === "retry") {
    assertRetryable(jobs, edits);
  }

  const redact = kind !== "retry" && options.redact === true;
  const records = jobs.map((job) => toRecord(job, kind === "retry" ? getEdit(edits, job.id).text : null, redact));
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    kind,
    source,
    exportedAt: exportedAt.toISOString(),
    redacted: redact,
    count: records.length,
    records,
  };
}
