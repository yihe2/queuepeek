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
