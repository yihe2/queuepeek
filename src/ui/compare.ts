import { deltaTotals, groupDeltas, isUnchanged, type DumpDelta, type GroupDelta, type Match } from "../compare";
import { groupLabel } from "../grouping";
import type { Job } from "../types";
import { escapeHtml } from "./escape";
import { plural, queueName, shortTime, truncate } from "./format";

export type CompareNames = {
  before: string;
  after: string;
};

/** Which side of the compare is the dump loaded in the workbench; only its jobs can be opened. */
export type CurrentSide = "before" | "after";

/** Long lists are cut off; the totals above them stay exact. */
const MAX_LISTED = 50;

function change(before: number, after: number): string {
  const diff = after - before;
  if (diff === 0) {
    return `<td class="num delta">0</td>`;
  }
  return `<td class="num delta ${diff > 0 ? "is-up" : "is-down"}">${diff > 0 ? "+" : "−"}${Math.abs(diff)}</td>`;
}

function groupTable(rows: GroupDelta[]): string {
  if (rows.length === 0) {
    return `<p class="empty">Both dumps are empty.</p>`;
  }
  return `
    <table class="compare-groups">
      <thead>
        <tr><th>Error</th><th class="num">Before</th><th class="num">After</th><th class="num">Change</th><th class="num">New</th><th class="num">Gone</th></tr>
      </thead>
      <tbody>${rows
        .map(
          (row) => `
          <tr>
            <td>
              <strong>${escapeHtml(groupLabel(row))}</strong>
              ${row.message === "" ? "" : `<span class="compare-message">${escapeHtml(truncate(row.message, 90))}</span>`}
            </td>
            <td class="num">${row.before}</td>
            <td class="num">${row.after}</td>
            ${change(row.before, row.after)}
            <td class="num">${row.added}</td>
            <td class="num">${row.gone}</td>
          </tr>`,
        )
        .join("")}</tbody>
    </table>`;
}

function jobCells(job: Job, tag = ""): string {
  return `
    <td class="job-id">${escapeHtml(job.id)}${tag}</td>
    <td>${escapeHtml(queueName(job.queue))}</td>
    <td>${escapeHtml(job.errorClass || "(no error class)")}</td>`;
}

function openable(job: Job | null): string {
  return job === null ? "" : ` class="is-openable" data-compare-job="${escapeHtml(job.id)}" title="Open in triage"`;
}

function jobRow(job: Job, inCurrent: boolean): string {
  return `
    <tr${openable(inCurrent ? job : null)}>
      ${jobCells(job)}
      <td class="num">${job.attempts}</td>
      <td class="time">${escapeHtml(shortTime(job.failedAt))}</td>
    </tr>`;
}

function stillRow(match: Match, current: CurrentSide): string {
  const redriven =
    match.by === "payload"
      ? ` <span class="tag" title="Same queue and payload under a new id">was ${escapeHtml(match.before.id)}</span>`
      : "";
  return `
    <tr${openable(match[current])}>
      ${jobCells(match.after, redriven)}
      <td class="num">${match.before.attempts} → ${match.after.attempts}</td>
      <td class="time">${escapeHtml(shortTime(match.after.failedAt))}</td>
    </tr>`;
}

function section(title: string, count: number, rows: string[], open: boolean): string {
  if (count === 0) {
    return "";
  }
  const more = count > MAX_LISTED ? `<p class="more">${count - MAX_LISTED} more not shown.</p>` : "";
  return `
    <details class="compare-list"${open ? " open" : ""}>
      <summary>${title} <span>${count}</span></summary>
      <table class="jobs">
        <thead><tr><th>Job</th><th>Queue</th><th>Error</th><th class="num">Attempts</th><th>Failed (UTC)</th></tr></thead>
        <tbody>${rows.slice(0, MAX_LISTED).join("")}</tbody>
      </table>
      ${more}
    </details>`;
}

export function renderCompare(container: Element, delta: DumpDelta, names: CompareNames, current: CurrentSide): void {
  const totals = deltaTotals(delta);
  const redriven = totals.redriven === 0 ? "" : ` <span>(${totals.redriven} redriven under a new id)</span>`;
  const unchanged =
    isUnchanged(totals) && totals.before > 0
      ? `<p class="compare-note is-unchanged">Nothing changed: every job is still failing under the same id. Did you open the same dump twice?</p>`
      : "";

  container.innerHTML = `
    <header class="compare-head">
      <h2>Compare</h2>
      <span class="compare-files"><code>${escapeHtml(names.before)}</code> → <code>${escapeHtml(names.after)}</code></span>
      <button type="button" class="revert" data-swap-compare title="Treat the other file as the earlier dump">Swap</button>
      <button type="button" class="revert" data-close-compare>Back to triage</button>
    </header>
    <p class="compare-note">${plural(totals.before, "job")} before, ${plural(totals.after, "job")} after. Read-only: nothing here changes edits, flags, or exports.</p>
    ${unchanged}
    <ul class="compare-totals">
      <li class="is-added"><strong>${totals.added}</strong> new</li>
      <li class="is-gone"><strong>${totals.gone}</strong> gone</li>
      <li class="is-still"><strong>${totals.still}</strong> still failing${redriven}</li>
    </ul>
    ${groupTable(groupDeltas(delta))}
    ${section("Still failing", totals.still, delta.still.map((match) => stillRow(match, current)), true)}
    ${section("New", totals.added, delta.added.map((job) => jobRow(job, current === "after")), false)}
    ${section("Gone", totals.gone, delta.gone.map((job) => jobRow(job, current === "before")), false)}`;
}
