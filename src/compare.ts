import type { Job } from "./types";

/** The same job seen in both dumps. */
export type Match = {
  before: Job;
  after: Job;
};

/**
 * What changed between an earlier and a later dump of the same DLQ. Read-only: nothing
 * here touches edits, poison flags, or the jobs themselves.
 */
export type DumpDelta = {
  /** In the later dump only: failures that are new since the first dump. */
  added: Job[];
  /** In the earlier dump only: retried successfully, deleted, or expired. */
  gone: Job[];
  /** In both dumps: still failing. */
  still: Match[];
};

export function compareDumps(before: Job[], after: Job[]): DumpDelta {
  const byId = new Map<string, Job>();
  for (const job of before) {
    if (!byId.has(job.id)) {
      byId.set(job.id, job);
    }
  }

  const added: Job[] = [];
  const still: Match[] = [];
  const matched = new Set<Job>();

  for (const job of after) {
    const earlier = byId.get(job.id);
    if (earlier && !matched.has(earlier)) {
      matched.add(earlier);
      still.push({ before: earlier, after: job });
    } else {
      added.push(job);
    }
  }

  return { added, gone: before.filter((job) => !matched.has(job)), still };
}
