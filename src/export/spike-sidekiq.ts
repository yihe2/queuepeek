// SPIKE: Sidekiq job hashes ready to push back onto `queue:<name>`, to see whether a
// Sidekiq-shaped file is worth keeping next to the generic retry file.
import { isRecord } from "../detect";
import { getEdit, type Edits } from "../edits";
import type { Job } from "../types";

const ACTIVE_JOB_WRAPPER = "ActiveJob::QueueAdapters::SidekiqAdapter::JobWrapper";

/** Keys Sidekiq adds when a job fails; a re-enqueued job starts without them. */
const FAILURE_KEYS = ["error_class", "error_message", "error_backtrace", "failed_at", "retried_at", "retry_count", "dead"];

export type SidekiqJobHash = Record<string, unknown>;

function newJid(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The editor shows `{ class, args }`; ActiveJob keeps the real arguments one level down. */
function argsFor(job: Job, edited: unknown): unknown[] {
  const args = isRecord(edited) && Array.isArray(edited.args) ? edited.args : [];
  const raw = job.raw;
  const [wrapper] = Array.isArray(raw.args) ? raw.args : [];
  if (raw.class === ACTIVE_JOB_WRAPPER && isRecord(wrapper)) {
    return [{ ...wrapper, arguments: args }];
  }
  return args;
}

export function sidekiqRetryHashes(jobs: Job[], edits: Edits, now: Date): SidekiqJobHash[] {
  return jobs.map((job) => {
    const text = getEdit(edits, job.id).text;
    const payload = text === null ? job.payload : JSON.parse(text);
    const hash: SidekiqJobHash = { ...job.raw };
    for (const key of FAILURE_KEYS) {
      delete hash[key];
    }
    return {
      ...hash,
      args: argsFor(job, payload),
      jid: newJid(),
      enqueued_at: now.getTime() / 1000,
    };
  });
}
