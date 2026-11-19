import type { Edits, JobEdit } from "../edits";
import { filterOptions, type JobFilter } from "../filters";
import type { PoisonMark, PoisonOverrides } from "../poison";
import type { JobSort } from "../sorting";
import type { Job } from "../types";
import { dumpFingerprint, type Session } from "./serialize";

export type RestoredSession = {
  edits: Edits;
  overrides: PoisonOverrides;
  filter: JobFilter;
  sort: JobSort;
  selectedGroupId: string | null;
  selectedJobId: string | null;
  /** False when the session was saved against a different dump; ids that still match are applied anyway. */
  sameDump: boolean;
  /** Edits and overrides whose job is not in this dump. */
  dropped: number;
};

export function isSameDump(session: Session, jobs: Job[]): boolean {
  return session.fingerprint === dumpFingerprint(jobs);
}

/**
 * Matches by job id, so a session also partly applies to a later dump of the same queue:
 * jobs still dead keep their edits and flags, jobs that were redriven since are dropped.
 */
export function restoreSession(session: Session, jobs: Job[]): RestoredSession {
  const ids = new Set(jobs.map((job) => job.id));
  const edits = new Map<string, JobEdit>();
  const overrides = new Map<string, PoisonMark>();
  let dropped = 0;

  for (const { id, text, included } of session.edits) {
    if (ids.has(id)) {
      edits.set(id, { text, included });
    } else {
      dropped += 1;
    }
  }
  for (const { id, mark } of session.overrides) {
    if (ids.has(id)) {
      overrides.set(id, mark);
    } else {
      dropped += 1;
    }
  }

  // A filter on a queue or class this dump does not have would hide everything with no way to pick it again.
  const options = filterOptions(jobs);
  const filter: JobFilter = {
    ...session.filter,
    queue: session.filter.queue !== null && options.queues.includes(session.filter.queue) ? session.filter.queue : null,
    errorClass:
      session.filter.errorClass !== null && options.classes.includes(session.filter.errorClass)
        ? session.filter.errorClass
        : null,
  };

  return {
    edits,
    overrides,
    filter,
    sort: session.sort,
    selectedGroupId: session.selectedGroupId,
    selectedJobId: session.selectedJobId !== null && ids.has(session.selectedJobId) ? session.selectedJobId : null,
    sameDump: isSameDump(session, jobs),
    dropped,
  };
}
