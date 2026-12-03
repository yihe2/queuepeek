import type { Job } from "./types";

/** The same job seen in both dumps. */
export type Match = {
  before: Job;
  after: Job;
  /**
   * `payload` means the ids differ but the queue and payload are identical, which is what a
   * redrive looks like: SQS and Sidekiq both give the message a new id when it is re-enqueued.
   */
  by: "id" | "payload";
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

/** Key order and whitespace differ between exporters, so JSON payloads are compared canonically. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function payloadKey(job: Job): string {
  const payload =
    job.payload === undefined || typeof job.payload === "string" ? job.payloadText.trim() : canonical(job.payload);
  return `${job.queue}\u0000${payload}`;
}

export function compareDumps(before: Job[], after: Job[]): DumpDelta {
  const byId = new Map<string, Job>();
  for (const job of before) {
    if (!byId.has(job.id)) {
      byId.set(job.id, job);
    }
  }

  const matched = new Set<Job>();
  const pairs = new Map<Job, Match>();
  const unmatched: Job[] = [];

  for (const job of after) {
    const earlier = byId.get(job.id);
    if (earlier && !matched.has(earlier)) {
      matched.add(earlier);
      pairs.set(job, { before: earlier, after: job, by: "id" });
    } else {
      unmatched.push(job);
    }
  }

  // Only jobs that found no id match are paired by payload, one to one, in dump order.
  const byPayload = new Map<string, Job[]>();
  for (const job of before) {
    if (!matched.has(job)) {
      const key = payloadKey(job);
      byPayload.set(key, [...(byPayload.get(key) ?? []), job]);
    }
  }
  for (const job of unmatched) {
    const earlier = byPayload.get(payloadKey(job))?.shift();
    if (earlier) {
      matched.add(earlier);
      pairs.set(job, { before: earlier, after: job, by: "payload" });
    }
  }

  const still: Match[] = [];
  const added: Job[] = [];
  for (const job of after) {
    const pair = pairs.get(job);
    if (pair) {
      still.push(pair);
    } else {
      added.push(job);
    }
  }

  return { added, gone: before.filter((job) => !matched.has(job)), still };
}
