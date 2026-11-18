import type { Edits, JobEdit } from "../edits";
import type { JobFilter } from "../filters";
import { fnv1a32 } from "../grouping/ids";
import type { PoisonMark, PoisonOverrides } from "../poison";
import type { JobSort } from "../sorting";
import type { Job } from "../types";

export const SESSION_FORMAT = "queuepeek-session";
export const SESSION_VERSION = 1;

/**
 * What an operator did to a dump, without the dump itself. Payloads can hold customer data
 * and dumps can run to many megabytes, so a session only stores job ids, edits, and view
 * state, and is restored on top of the same dump loaded again.
 */
export type Session = {
  format: typeof SESSION_FORMAT;
  version: typeof SESSION_VERSION;
  source: string;
  /** Identifies the dump; see `dumpFingerprint`. */
  fingerprint: string;
  jobCount: number;
  savedAt: string;
  filter: JobFilter;
  sort: JobSort;
  selectedGroupId: string | null;
  selectedJobId: string | null;
  edits: ({ id: string } & JobEdit)[];
  overrides: { id: string; mark: PoisonMark }[];
};

export type SessionInput = {
  source: string;
  jobs: Job[];
  filter: JobFilter;
  sort: JobSort;
  selectedGroupId: string | null;
  selectedJobId: string | null;
  edits: Edits;
  overrides: PoisonOverrides;
  savedAt: Date;
};

/**
 * Job count plus a hash of the job ids in order. The file name alone is not enough: the same
 * export script writes `dlq.json` every day.
 */
export function dumpFingerprint(jobs: Job[]): string {
  const hash = fnv1a32(jobs.map((job) => job.id).join("\u0000"));
  return `${jobs.length}-${hash.toString(16).padStart(8, "0")}`;
}

/** A session file or stored entry that cannot be used. The message says which part is wrong. */
export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionError";
  }
}

const SORT_KEYS: readonly string[] = ["dump", "queue", "attempts", "failedAt"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function fail(field: string): never {
  throw new SessionError(`Session is corrupt: ${field} is missing or has the wrong type.`);
}

function readFilter(value: unknown): JobFilter {
  if (
    !isObject(value) ||
    !isTextOrNull(value.queue) ||
    !isTextOrNull(value.errorClass) ||
    typeof value.minAttempts !== "number" ||
    !Number.isFinite(value.minAttempts) ||
    value.minAttempts < 0 ||
    !isText(value.text)
  ) {
    fail("filter");
  }
  return { queue: value.queue, errorClass: value.errorClass, minAttempts: value.minAttempts, text: value.text };
}

function readSort(value: unknown): JobSort {
  if (
    !isObject(value) ||
    !isText(value.key) ||
    !SORT_KEYS.includes(value.key) ||
    (value.direction !== "asc" && value.direction !== "desc")
  ) {
    fail("sort");
  }
  return { key: value.key as JobSort["key"], direction: value.direction };
}

function readEdits(value: unknown): Session["edits"] {
  if (!Array.isArray(value)) {
    fail("edits");
  }
  return value.map((entry, index) => {
    if (!isObject(entry) || !isText(entry.id) || !isTextOrNull(entry.text) || typeof entry.included !== "boolean") {
      fail(`edits[${index}]`);
    }
    return { id: entry.id, text: entry.text, included: entry.included };
  });
}

function readOverrides(value: unknown): Session["overrides"] {
  if (!Array.isArray(value)) {
    fail("overrides");
  }
  return value.map((entry, index) => {
    if (!isObject(entry) || !isText(entry.id) || (entry.mark !== "poison" && entry.mark !== "clear")) {
      fail(`overrides[${index}]`);
    }
    return { id: entry.id, mark: entry.mark };
  });
}

/** Checks every field instead of trusting a cast, because sessions come back from disk and from other people. */
export function parseSession(value: unknown): Session {
  if (!isObject(value) || value.format !== SESSION_FORMAT) {
    throw new SessionError("Not a Queuepeek session file.");
  }
  if (typeof value.version !== "number" || value.version > SESSION_VERSION) {
    throw new SessionError(`Session version ${String(value.version)} is newer than this Queuepeek understands.`);
  }
  if (value.version !== SESSION_VERSION) {
    fail("version");
  }
  if (!isText(value.source)) fail("source");
  if (!isText(value.fingerprint)) fail("fingerprint");
  if (typeof value.jobCount !== "number") fail("jobCount");
  if (!isText(value.savedAt) || Number.isNaN(Date.parse(value.savedAt))) fail("savedAt");
  if (!isTextOrNull(value.selectedGroupId)) fail("selectedGroupId");
  if (!isTextOrNull(value.selectedJobId)) fail("selectedJobId");

  return {
    format: SESSION_FORMAT,
    version: SESSION_VERSION,
    source: value.source,
    fingerprint: value.fingerprint,
    jobCount: value.jobCount,
    savedAt: value.savedAt,
    filter: readFilter(value.filter),
    sort: readSort(value.sort),
    selectedGroupId: value.selectedGroupId,
    selectedJobId: value.selectedJobId,
    edits: readEdits(value.edits),
    overrides: readOverrides(value.overrides),
  };
}

export function parseSessionText(text: string): Session {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SessionError("Session file is not valid JSON.");
  }
  return parseSession(value);
}

export function serializeSession(input: SessionInput): Session {
  return {
    format: SESSION_FORMAT,
    version: SESSION_VERSION,
    source: input.source,
    fingerprint: dumpFingerprint(input.jobs),
    jobCount: input.jobs.length,
    savedAt: input.savedAt.toISOString(),
    filter: { ...input.filter },
    sort: { ...input.sort },
    selectedGroupId: input.selectedGroupId,
    selectedJobId: input.selectedJobId,
    edits: [...input.edits].map(([id, edit]) => ({ id, text: edit.text, included: edit.included })),
    overrides: [...input.overrides].map(([id, mark]) => ({ id, mark })),
  };
}
