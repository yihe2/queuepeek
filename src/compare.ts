import { groupId } from "./grouping/ids";
import { normalizeMessage } from "./grouping/messages";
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

/** Groups jobs by a key, keeping dump order inside each bucket. */
function bucket(jobs: Job[], key: (job: Job) => string): Map<string, Job[]> {
  const buckets = new Map<string, Job[]>();
  for (const job of jobs) {
    const k = key(job);
    buckets.set(k, [...(buckets.get(k) ?? []), job]);
  }
  return buckets;
}

export function compareDumps(before: Job[], after: Job[]): DumpDelta {
  // Ids are not always unique (generic dumps, a message dumped twice), so copies pair off in order.
  const byId = bucket(before, (job) => job.id);

  const matched = new Set<Job>();
  const pairs = new Map<Job, Match>();
  const unmatched: Job[] = [];

  for (const job of after) {
    const earlier = byId.get(job.id)?.shift();
    if (earlier) {
      matched.add(earlier);
      pairs.set(job, { before: earlier, after: job, by: "id" });
    } else {
      unmatched.push(job);
    }
  }

  // Only jobs that found no id match are paired by payload, one to one, in dump order.
  const byPayload = bucket(
    before.filter((job) => !matched.has(job)),
    payloadKey,
  );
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

export type DeltaTotals = {
  before: number;
  after: number;
  added: number;
  gone: number;
  still: number;
  /** Still-failing jobs matched by payload rather than id. */
  redriven: number;
};

/** Matching is one to one, so `gone + still` is the earlier dump and `added + still` the later one. */
export function deltaTotals(delta: DumpDelta): DeltaTotals {
  const still = delta.still.length;
  return {
    before: delta.gone.length + still,
    after: delta.added.length + still,
    added: delta.added.length,
    gone: delta.gone.length,
    still,
    redriven: delta.still.filter((match) => match.by === "payload").length,
  };
}

/** Every job still failing under the same id: the second dump is the first one again, or nothing moved. */
export function isUnchanged(totals: DeltaTotals): boolean {
  return totals.added === 0 && totals.gone === 0 && totals.redriven === 0;
}

/** Per error group, using the same keys as the sidebar so a row lines up with a group there. */
export type GroupDelta = {
  id: string;
  errorClass: string;
  message: string;
  before: number;
  after: number;
  added: number;
  gone: number;
  still: number;
};

export function groupDeltas(delta: DumpDelta): GroupDelta[] {
  const rows = new Map<string, GroupDelta>();
  const row = (job: Job): GroupDelta => {
    const errorClass = job.errorClass.trim();
    const message = normalizeMessage(job.errorMessage);
    const id = groupId(errorClass, message);
    let found = rows.get(id);
    if (!found) {
      found = { id, errorClass, message, before: 0, after: 0, added: 0, gone: 0, still: 0 };
      rows.set(id, found);
    }
    return found;
  };

  for (const job of delta.gone) {
    row(job).before += 1;
    row(job).gone += 1;
  }
  for (const job of delta.added) {
    row(job).after += 1;
    row(job).added += 1;
  }
  // A job whose error changed between dumps counts as still failing under its latest error.
  for (const { before, after } of delta.still) {
    row(before).before += 1;
    row(after).after += 1;
    row(after).still += 1;
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.after - a.after || b.before - a.before || (a.errorClass < b.errorClass ? -1 : a.errorClass > b.errorClass ? 1 : 0),
  );
}
