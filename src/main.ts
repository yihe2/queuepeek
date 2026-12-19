import { compareDumps, deltaTotals, isUnchanged, type DumpDelta } from "./compare";
import { MixedDumpError, type DetectedProducer } from "./detect";
import {
  editPayload,
  getEdit,
  isEdited,
  isIncluded,
  noEdits,
  retrySummary,
  revertPayload,
  setIncluded,
  type Edits,
} from "./edits";
import { buildExport, ExportError, type ExportKind } from "./export/files";
import { partitionJobs, type Partition } from "./export/partition";
import { buildSqsBatches } from "./export/sqs-batch";
import { emptyFilter, filterJobs, filterOptions, type FilterOptions, type JobFilter } from "./filters";
import { groupJobs } from "./grouping";
import {
  describeReason,
  findPoison,
  isPoison,
  noOverrides,
  POISON_GROUP_ID,
  poisonGroup,
  poisonJobs,
  poisonReasons,
  togglePoison,
  type PoisonOverrides,
  type PoisonReport,
} from "./poison";
import { redactPayload, redactText, type RedactedPayload } from "./redact";
import { restoreSession } from "./session/restore";
import {
  dumpFingerprint,
  parseSessionText,
  serializeSession,
  SessionError,
  type Session,
} from "./session/serialize";
import { deleteSession, listSessions, loadSession, saveSession } from "./session/store";
import { dumpOrder, nextSort, type JobSort, type SortKey } from "./sorting";
import { DumpLoadError } from "./load";
import { readDump } from "./read-dump";
import { SAMPLE, SAMPLE_LATER } from "./samples";
import {
  emptyState,
  loadGroups,
  selectedGroup,
  selectedJob,
  selectGroup,
  selectJob,
  type WorkbenchState,
} from "./state";
import "./styles.css";
import type { Job, ParseIssue } from "./types";
import { downloadJson, exportFileName, sessionFileName, sqsBatchFileName } from "./ui/download";
import { renderCompare } from "./ui/compare";
import { escapeHtml } from "./ui/escape";
import { readFilterBar, renderFilterBar, renderNoMatches, showFilterCount } from "./ui/filters";
import { payloadPreview, plural, shortTime } from "./ui/format";
import { prettyPayload, renderPayload, showPayloadCheck, type PoisonView, type SecretView } from "./ui/payload";
import { renderSessionList } from "./ui/sessions";
import { renderGroupList } from "./ui/sidebar";
import { markEdited, renderJobTable } from "./ui/table";

const root = document.querySelector("#app");

if (!root) {
  throw new Error("Missing #app root");
}

root.innerHTML = `
  <header class="topbar">
    <h1>Queuepeek</h1>
    <p>Dead-letter workbench</p>
    <p class="retry-summary" id="retry-summary"></p>
    <label class="redact-toggle" title="Hide passwords, tokens and similar fields on screen">
      <input type="checkbox" id="redact-toggle" checked />
      Redact secrets
    </label>
    <div class="exports" id="exports" hidden>
      <button type="button" data-save-session>Save session</button>
      <button type="button" data-download-session>Download session</button>
      <label class="file-button">
        Open session
        <input id="session-file" type="file" accept=".json,application/json" />
      </label>
      <label class="file-button" title="Open a later dump of the same queue to see what is new, gone, and still failing">
        Compare with…
        <input id="compare-file" type="file" accept=".json,.jsonl,application/json" />
      </label>
      <button type="button" data-compare-sample hidden>Compare with Tuesday</button>
      <button type="button" data-export="retry"></button>
      <button type="button" data-export="leftover"></button>
      <button type="button" data-export="poison"></button>
      <button type="button" data-export-sqs hidden title="The retry batch as aws sqs send-message-batch input"></button>
      <label class="redact-toggle" title="Scrub secrets from the leftover and poison files. The retry file is always exact.">
        <input type="checkbox" id="redact-export" />
        Redact files
      </label>
    </div>
  </header>
  <div class="workspace">
    <aside class="sidebar">
      <h2>Groups</h2>
      <div id="groups"></div>
      <section class="sessions" id="sessions"></section>
    </aside>
    <main class="stage" id="stage">
      <label class="dropzone" id="dropzone">
        <input id="dump-file" type="file" accept=".json,.jsonl,application/json" />
        <strong>Drop a dump here</strong>
        <span>JSON or JSONL. Records are parsed locally; nothing leaves the browser.</span>
        <span class="file-meta" id="file-meta">No file selected.</span>
      </label>
      <section class="first-run" id="first-run">
        <h2>Triage a dead-letter queue without touching the queue</h2>
        <ol>
          <li>
            <strong>Load a dump.</strong> An SQS DLQ export, a Sidekiq dead set, a Redis list, or any JSON or JSONL
            with a payload and an error. It is read in this tab; nothing is uploaded.
          </li>
          <li>
            <strong>Work through the groups.</strong> Failures are grouped by error. Fix payloads, tick jobs to retry,
            and set poison messages aside.
          </li>
          <li>
            <strong>Export.</strong> Retry, poison, and leftover files that together cover every job, ready for your own
            redrive script.
          </li>
        </ol>
        <p class="first-run-sample">
          <button type="button" data-load-sample>Try the sample</button>
          <span>A checkout DLQ on a bad Monday: 12 jobs, 5 kinds of error, some poison, and one (fake) leaked token.</span>
        </p>
      </section>
      <div class="load-error" id="load-error" role="alert" hidden></div>
      <div class="session-offer" id="session-offer" hidden></div>
      <ul class="issues" id="issues" hidden></ul>
      <section class="compare-panel" id="compare" hidden></section>
      <form class="filter-bar" id="filters" hidden></form>
      <section class="jobs-panel" id="jobs"></section>
    </main>
    <aside class="inspector">
      <h2>Payload</h2>
      <div id="payload"></div>
    </aside>
  </div>
  <footer class="status" id="status">No dump loaded.</footer>
`;

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing #${id}`);
  }
  return node as T;
}

const input = byId<HTMLInputElement>("dump-file");
const dropzone = byId("dropzone");
const fileMeta = byId("file-meta");
const loadError = byId("load-error");
const issueList = byId("issues");
const filtersNode = byId<HTMLFormElement>("filters");
const groupsNode = byId("groups");
const jobsNode = byId("jobs");
const payloadNode = byId("payload");
const status = byId("status");
const retryNode = byId("retry-summary");
const exportsNode = byId("exports");
const sessionOffer = byId("session-offer");
const sessionsNode = byId("sessions");
const sessionInput = byId<HTMLInputElement>("session-file");
const redactToggle = byId<HTMLInputElement>("redact-toggle");
const redactExport = byId<HTMLInputElement>("redact-export");
const stage = byId("stage");
const firstRun = byId("first-run");
const compareSampleButton = exportsNode.querySelector<HTMLButtonElement>("[data-compare-sample]");
const sqsBatchButton = exportsNode.querySelector<HTMLButtonElement>("[data-export-sqs]");
const compareNode = byId("compare");
const compareInput = byId<HTMLInputElement>("compare-file");

const EXPORT_LABELS: Record<ExportKind, string> = {
  retry: "Export retry",
  leftover: "Export leftover",
  poison: "Export poison",
};

const MAX_SHOWN_ISSUES = 20;

let state: WorkbenchState = emptyState;
let jobs: Job[] = [];
let options: FilterOptions = filterOptions([]);
let filter: JobFilter = emptyFilter;
let sort: JobSort = dumpOrder;
let edits: Edits = noEdits;
let report: PoisonReport = findPoison([]);
let overrides: PoisonOverrides = noOverrides;
let sourceName = "";
let sourceProducer: DetectedProducer = "unknown";
let redacting = true;
let revealed = new Set<string>();

/** A second dump opened for compare. It is never edited, flagged, saved, or exported. */
type Comparison = {
  name: string;
  other: Job[];
  /** By default the loaded dump is the earlier one; swapped makes it the later one. */
  swapped: boolean;
  delta: DumpDelta;
};
let comparison: Comparison | null = null;

function buildComparison(name: string, other: Job[], swapped: boolean): Comparison {
  return { name, other, swapped, delta: swapped ? compareDumps(other, jobs) : compareDumps(jobs, other) };
}

const poisoned = (jobId: string) => isPoison(report, overrides, jobId);

/** Redacts what the editor would show: the edit if there is one, otherwise the original payload. */
function redactedView(job: Job): RedactedPayload {
  const edit = getEdit(edits, job.id).text;
  return edit === null ? redactPayload(job) : redactText(edit);
}

function previewText(job: Job): string {
  return redacting ? payloadPreview({ ...job, payloadText: redactPayload(job).compact }) : payloadPreview(job);
}

/** Editing redacted text would write "[redacted]" back into the payload, so masked jobs are read-only. */
function secretView(job: Job | null): SecretView {
  if (job === null || !redacting) {
    return { paths: [], masked: null };
  }
  const view = redactedView(job);
  if (view.paths.length === 0) {
    return { paths: [], masked: null };
  }
  return { paths: view.paths, masked: revealed.has(job.id) ? null : view.pretty };
}

function poisonView(job: Job | null): PoisonView {
  return {
    poison: job !== null && poisoned(job.id),
    reasons: job === null ? [] : poisonReasons(report, job.id).map(describeReason),
    mark: job === null ? undefined : overrides.get(job.id),
  };
}

function applyFilter(): void {
  const shown = filterJobs(jobs, filter);
  const groups = groupJobs(shown);
  const poison = poisonGroup(poisonJobs(shown, report, overrides));
  state = loadGroups(poison ? [...groups, poison] : groups, state);
  showFilterCount(filtersNode, filter, shown.length, jobs.length);
  render();
}

function clearFilters(): void {
  filter = emptyFilter;
  renderFilterBar(filtersNode, options, filter);
  applyFilter();
}

function resetFilters(loaded: Job[]): void {
  jobs = loaded;
  options = filterOptions(loaded);
  filter = emptyFilter;
  renderFilterBar(filtersNode, options, filter);
  filtersNode.toggleAttribute("hidden", loaded.length === 0);
}

function render(): void {
  const noMatches = jobs.length > 0 && state.groups.length === 0;

  firstRun.toggleAttribute("hidden", jobs.length > 0);
  renderGroupList(groupsNode, state.groups, state.selectedGroupId, noMatches ? "No groups match." : undefined);
  if (noMatches) {
    renderNoMatches(jobsNode, jobs.length);
  } else {
    renderJobTable(jobsNode, selectedGroup(state), state.selectedJobId, sort, edits, poisoned, previewText);
  }
  const job = selectedJob(state);
  renderPayload(payloadNode, job, edits, poisonView(job), secretView(job));
  renderRetrySummary();
}

function renderRetrySummary(): void {
  const { included, edited, invalid } = retrySummary(jobs, edits);
  const poisonIncluded = jobs.filter((job) => isIncluded(edits, job.id) && poisoned(job.id)).length;
  const parts = [`${included} in retry batch`, `${edited} edited`];
  if (invalid > 0) {
    parts.push(`${invalid} invalid`);
  }
  if (poisonIncluded > 0) {
    parts.push(`${poisonIncluded} poison in batch`);
  }
  retryNode.textContent = jobs.length === 0 ? "" : parts.join(" · ");
  retryNode.classList.toggle("has-invalid", invalid > 0 || poisonIncluded > 0);
  renderExports();
}

function currentPartition(): Partition {
  return partitionJobs(jobs, edits, poisoned);
}

function renderExports(): void {
  const partition = currentPartition();

  exportsNode.toggleAttribute("hidden", jobs.length === 0);
  compareSampleButton?.toggleAttribute("hidden", sourceName !== SAMPLE.name);
  if (sqsBatchButton) {
    const count = partition.retry.length;
    sqsBatchButton.hidden = sourceProducer !== "sqs";
    sqsBatchButton.textContent = `SQS batches (${count})`;
    sqsBatchButton.disabled = count === 0;
  }
  for (const button of exportsNode.querySelectorAll<HTMLButtonElement>("[data-export]")) {
    const kind = button.dataset.export as ExportKind;
    const count = partition[kind].length;
    button.textContent = `${EXPORT_LABELS[kind]} (${count})`;
    button.disabled = count === 0;
    button.title = count === 0 ? "Nothing to export" : "";
  }
}

function setStatus(text: string, isError = false): void {
  status.textContent = text;
  status.classList.toggle("is-error", isError);
}

/** Brings a job into view, clearing filters if they hide it. With `edit`, also reveals it and puts the caret in its editor. */
function focusJob(jobId: string, edit = true): void {
  const find = () =>
    state.groups.find((group) => group.id !== POISON_GROUP_ID && group.jobs.some((job) => job.id === jobId));
  let group = find();
  if (!group) {
    clearFilters();
    group = find();
  }
  if (!group) {
    return;
  }
  state = selectJob(selectGroup(state, group.id), jobId);
  if (edit) {
    revealed.add(jobId);
  }
  render();
  if (edit) {
    payloadNode.querySelector<HTMLTextAreaElement>("[data-payload-editor]")?.focus();
  }
}

function currentSession(): Session {
  return serializeSession({
    source: sourceName,
    jobs,
    filter,
    sort,
    selectedGroupId: state.selectedGroupId,
    selectedJobId: state.selectedJobId,
    edits,
    overrides,
    savedAt: new Date(),
  });
}

function refreshSessions(): void {
  listSessions()
    .then((list) => {
      renderSessionList(sessionsNode, list, jobs.length > 0 ? dumpFingerprint(jobs) : null, jobs.length > 0);
    })
    .catch(() => {
      sessionsNode.innerHTML = `<h2>Sessions</h2><p class="empty">Sessions are unavailable in this browser.</p>`;
    });
}

function deleteStored(key: string): void {
  deleteSession(key)
    .then(refreshSessions)
    .catch(() => setStatus("Could not delete the session.", true));
}

function saveCurrentSession(): void {
  saveSession(currentSession())
    .then(() => {
      setStatus(`Session saved for ${sourceName}.`);
      sessionOffer.toggleAttribute("hidden", true);
      refreshSessions();
    })
    .catch((error: unknown) => {
      setStatus(error instanceof Error ? `Could not save the session: ${error.message}` : "Could not save the session.", true);
    });
}

function applySession(session: Session): void {
  const restored = restoreSession(session, jobs);

  edits = restored.edits;
  overrides = restored.overrides;
  filter = restored.filter;
  sort = restored.sort;
  state = { ...state, selectedGroupId: restored.selectedGroupId, selectedJobId: restored.selectedJobId };
  renderFilterBar(filtersNode, options, filter);
  applyFilter();
  sessionOffer.toggleAttribute("hidden", true);

  const notes: string[] = [];
  if (!restored.sameDump) {
    notes.push(`it was saved against a different dump (${session.source}); only matching job ids were applied`);
  }
  if (restored.dropped > 0) {
    notes.push(`${restored.dropped} skipped for jobs not in this dump`);
  }
  setStatus(
    `Restored the session saved ${shortTime(session.savedAt)} UTC${notes.length > 0 ? `, but ${notes.join("; ")}` : ""}.`,
    !restored.sameDump,
  );
}

/** After a load, offers the session stored for exactly this dump, if any. */
function offerStoredSession(): void {
  const fingerprint = dumpFingerprint(jobs);
  sessionOffer.toggleAttribute("hidden", true);
  loadSession(fingerprint)
    .then((session) => {
      if (fingerprint !== dumpFingerprint(jobs)) {
        return;
      }
      sessionOffer.innerHTML = `
        <span>A session for this dump was saved ${escapeHtml(shortTime(session.savedAt))} UTC.</span>
        <button type="button" data-restore-session="${escapeHtml(fingerprint)}">Restore</button>
        <button type="button" data-dismiss-session>Dismiss</button>`;
      sessionOffer.toggleAttribute("hidden", false);
    })
    .catch(() => {
      // Nothing stored for this dump, or IndexedDB is unavailable; there is nothing to offer.
    });
}

function downloadSession(): void {
  const session = currentSession();
  const name = sessionFileName(sourceName, new Date(session.savedAt));
  downloadJson(name, session);
  setStatus(`Session written to ${name}. It holds edited payloads, so treat it like the dump.`);
}

function openSessionFile(file: File): void {
  file
    .text()
    .then((text) => applySession(parseSessionText(text)))
    .catch((error: unknown) => {
      setStatus(error instanceof SessionError ? error.message : `Could not read ${file.name}.`, true);
    });
}

function restoreStored(key: string): void {
  loadSession(key)
    .then(applySession)
    .catch((error: unknown) => {
      setStatus(error instanceof SessionError ? error.message : "Could not read the stored session.", true);
    });
}

function showComparison(): void {
  if (comparison) {
    const names = comparison.swapped
      ? { before: comparison.name, after: sourceName }
      : { before: sourceName, after: comparison.name };
    renderCompare(compareNode, comparison.delta, names, comparison.swapped ? "after" : "before");
  } else {
    compareNode.innerHTML = "";
  }
  compareNode.toggleAttribute("hidden", comparison === null);
  stage.classList.toggle("is-comparing", comparison !== null);
}

function closeComparison(): void {
  comparison = null;
  showComparison();
}

function compareText(name: string, text: string): void {
  const other = readDump(name, text);
  comparison = buildComparison(name, other.jobs, false);
  showComparison();
  const totals = deltaTotals(comparison.delta);
  const notes: string[] = [];
  if (isUnchanged(totals)) {
    notes.push("nothing changed; every job is still failing under the same id");
  }
  if (other.producer !== sourceProducer) {
    notes.push(`${name} is ${other.producer}, not ${sourceProducer}, so ids cannot match and only identical payloads pair up`);
  }
  setStatus(
    `Comparing ${sourceName} with ${name}: ${totals.added} new · ${totals.gone} gone · ${totals.still} still failing` +
      (notes.length > 0 ? `. Note: ${notes.join("; ")}.` : "."),
    other.producer !== sourceProducer,
  );
}

function failCompare(name: string, error: unknown): void {
  const message =
    error instanceof DumpLoadError || error instanceof MixedDumpError ? error.message : `Could not read ${name}.`;
  setStatus(`Compare failed: ${message}`, true);
}

function openCompareFile(file: File): void {
  file
    .text()
    .then((text) => compareText(file.name, text))
    .catch((error: unknown) => failCompare(file.name, error));
}

function compareSample(): void {
  try {
    compareText(SAMPLE_LATER.name, SAMPLE_LATER.text);
  } catch (error) {
    failCompare(SAMPLE_LATER.name, error);
  }
}

/** Same jobs as the retry file, shaped for `aws sqs send-message-batch`. */
function exportSqsBatches(): void {
  const at = new Date();
  try {
    const file = buildSqsBatches(sourceName, currentPartition().retry, edits, at);
    const name = sqsBatchFileName(sourceName, at);
    downloadJson(name, file);
    const batches = file.queues.reduce((sum, queue) => sum + queue.batches.length, 0);
    setStatus(
      `Wrote ${plural(file.count, "message")} in ${batches} ${batches === 1 ? "batch" : "batches"} for ` +
        `${plural(file.queues.length, "queue")} to ${name}. Supply each queue URL when you send them.`,
    );
  } catch (error) {
    if (!(error instanceof ExportError)) {
      throw error;
    }
    setStatus(`SQS batch export refused. ${error.message}`, true);
    focusJob(error.jobIds[0]);
  }
}

function exportJobs(kind: ExportKind): void {
  const at = new Date();
  try {
    const file = buildExport(kind, sourceName, currentPartition()[kind], edits, at, { redact: redactExport.checked });
    const name = exportFileName(sourceName, kind, at);
    downloadJson(name, file);
    const note = file.redacted ? " Secrets were redacted; this file cannot be replayed." : "";
    setStatus(`Exported ${plural(file.count, "job")} to ${name}.${note}`);
  } catch (error) {
    if (!(error instanceof ExportError)) {
      throw error;
    }
    setStatus(`Retry export refused. ${error.message} Fix or revert it, then export again.`, true);
    focusJob(error.jobIds[0]);
  }
}

function locate(issue: ParseIssue): string {
  return issue.line === undefined ? `record ${issue.index}` : `line ${issue.line}`;
}

function renderIssues(issues: ParseIssue[]): void {
  issueList.innerHTML = issues
    .slice(0, MAX_SHOWN_ISSUES)
    .map((issue) => `<li><code>${locate(issue)}</code> ${escapeHtml(issue.message)}</li>`)
    .join("");

  if (issues.length > MAX_SHOWN_ISSUES) {
    issueList.innerHTML += `<li class="more">${issues.length - MAX_SHOWN_ISSUES} more skipped.</li>`;
  }

  issueList.toggleAttribute("hidden", issues.length === 0);
}

function showLoadError(message: string | null): void {
  loadError.textContent = message ?? "";
  loadError.toggleAttribute("hidden", message === null);
}

function closestData(event: Event, attribute: string): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest<HTMLElement>(`[${attribute}]`) : null;
}

/**
 * Handled on click rather than change: by the time change fires, a row click may already
 * have redrawn the table and detached the checkbox.
 */
function toggleInclude(event: Event): boolean {
  const box = event.target;
  if (!(box instanceof HTMLInputElement) || box.dataset.includeJob === undefined) {
    return false;
  }
  edits = setIncluded(edits, [box.dataset.includeJob], box.checked);
  render();
  return true;
}

function loadFile(file: File): void {
  fileMeta.textContent = `${file.name} · ${file.size} bytes`;
  file
    .text()
    .then((text) => loadText(file.name, text))
    .catch((error: unknown) => failLoad(file.name, error));
}

function loadSample(): void {
  fileMeta.textContent = `${SAMPLE.name} · built-in sample`;
  try {
    loadText(SAMPLE.name, SAMPLE.text);
  } catch (error) {
    failLoad(SAMPLE.name, error);
  }
}

/** Throws `DumpLoadError` or `MixedDumpError` before touching any state. */
function loadText(name: string, text: string): void {
  const { jobs: loaded, issues, producer } = readDump(name, text);

  sourceName = name;
  sourceProducer = producer;
  edits = noEdits;
  revealed = new Set();
  closeComparison();
  report = findPoison(loaded);
  overrides = noOverrides;
  resetFilters(loaded);
  applyFilter();
  dropzone.classList.add("is-compact");
  showLoadError(null);
  renderIssues(issues);
  setStatus(
    `${plural(loaded.length, "job")} · ` +
      `${plural(state.groups.filter((group) => group.id !== POISON_GROUP_ID).length, "group")} · ` +
      `${plural(poisonJobs(loaded, report, overrides).length, "poison job")} · ${producer} · ` +
      `${plural(issues.length, "parse issue")}`,
  );
  offerStoredSession();
  refreshSessions();
}

function failLoad(name: string, error: unknown): void {
  const message =
    error instanceof DumpLoadError || error instanceof MixedDumpError ? error.message : `Could not read ${name}.`;
  state = emptyState;
  sourceName = "";
  sourceProducer = "unknown";
  edits = noEdits;
  revealed = new Set();
  closeComparison();
  report = findPoison([]);
  overrides = noOverrides;
  resetFilters([]);
  dropzone.classList.remove("is-compact");
  showLoadError(message);
  sessionOffer.toggleAttribute("hidden", true);
  refreshSessions();
  renderIssues([]);
  render();
  setStatus("No dump loaded.");
}

exportsNode.addEventListener("click", (event) => {
  if (closestData(event, "data-save-session")) {
    saveCurrentSession();
    return;
  }
  if (closestData(event, "data-download-session")) {
    downloadSession();
    return;
  }
  if (closestData(event, "data-compare-sample")) {
    compareSample();
    return;
  }
  if (closestData(event, "data-export-sqs")) {
    exportSqsBatches();
    return;
  }
  const kind = closestData(event, "data-export")?.dataset.export;
  if (kind) {
    exportJobs(kind as ExportKind);
  }
});

root.addEventListener("click", (event) => {
  const key = closestData(event, "data-restore-session")?.dataset.restoreSession;
  const doomed = closestData(event, "data-delete-session")?.dataset.deleteSession;
  if (key) {
    restoreStored(key);
  } else if (doomed) {
    deleteStored(doomed);
  } else if (closestData(event, "data-dismiss-session")) {
    sessionOffer.toggleAttribute("hidden", true);
  }
});

groupsNode.addEventListener("click", (event) => {
  const groupId = closestData(event, "data-group-id")?.dataset.groupId;
  if (groupId) {
    state = selectGroup(state, groupId);
    render();
  }
});

filtersNode.addEventListener("input", () => {
  filter = readFilterBar(filtersNode, options);
  applyFilter();
});

filtersNode.addEventListener("submit", (event) => {
  event.preventDefault();
});

root.addEventListener("click", (event) => {
  if (closestData(event, "data-clear-filters")) {
    clearFilters();
  } else if (closestData(event, "data-load-sample")) {
    loadSample();
  }
});

/** Redraws replace the rows, so keyboard focus has to be put back on the new selected row. */
function focusSelectedRow(): void {
  jobsNode.querySelector<HTMLElement>('tr[data-job-id][tabindex="0"]')?.focus();
}

const ROW_KEYS: Record<string, (rows: HTMLElement[], index: number) => HTMLElement | undefined> = {
  ArrowDown: (rows, index) => rows[index + 1],
  ArrowUp: (rows, index) => rows[index - 1],
  Home: (rows) => rows[0],
  End: (rows) => rows.at(-1),
  PageDown: (rows, index) => rows[Math.min(rows.length - 1, index + 10)],
  PageUp: (rows, index) => rows[Math.max(0, index - 10)],
};

/** Enter on a row: the editor, or the reveal button when the payload is masked. */
function focusPayload(): void {
  payloadNode.querySelector<HTMLElement>("[data-payload-editor], [data-reveal-payload]")?.focus();
}

jobsNode.addEventListener("keydown", (event) => {
  const row = event.target instanceof HTMLTableRowElement && event.target.dataset.jobId !== undefined ? event.target : null;
  if (!row || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  const jobId = row.dataset.jobId as string;

  if (event.key === " ") {
    event.preventDefault();
    edits = setIncluded(edits, [jobId], !isIncluded(edits, jobId));
    render();
    focusSelectedRow();
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (state.selectedJobId !== jobId) {
      state = selectJob(state, jobId);
      render();
    }
    focusPayload();
    return;
  }

  const move = ROW_KEYS[event.key];
  if (!move) {
    return;
  }
  const rows = [...jobsNode.querySelectorAll<HTMLElement>("tr[data-job-id]")];
  const next = move(rows, rows.indexOf(row));
  event.preventDefault();
  if (!next?.dataset.jobId || next === row) {
    return;
  }
  state = selectJob(state, next.dataset.jobId);
  render();
  focusSelectedRow();
});

jobsNode.addEventListener("click", (event) => {
  if (toggleInclude(event)) {
    return;
  }

  const bulk = closestData(event, "data-include-group")?.dataset.includeGroup;
  const group = selectedGroup(state);
  if (bulk && group) {
    const targets = bulk === "on" ? group.jobs.filter((job) => !poisoned(job.id)) : group.jobs;
    edits = setIncluded(edits, targets.map((job) => job.id), bulk === "on");
    render();
    return;
  }

  const sortKey = closestData(event, "data-sort")?.dataset.sort;
  if (sortKey) {
    sort = nextSort(sort, sortKey as SortKey);
    render();
    return;
  }

  const jobId = closestData(event, "data-job-id")?.dataset.jobId;
  if (jobId !== undefined) {
    state = selectJob(state, jobId);
    render();
    focusSelectedRow();
  }
});

payloadNode.addEventListener("focusout", (event) => {
  const job = selectedJob(state);
  if (!job || !(event.target instanceof HTMLTextAreaElement) || !event.target.hasAttribute("data-payload-editor")) {
    return;
  }
  edits = editPayload(edits, job.id, event.target.value, prettyPayload(job));
  showPayloadCheck(payloadNode, job, edits);
  markEdited(jobsNode, job.id, isEdited(edits, job.id));
  renderRetrySummary();
});

/** Escape leaves the editor for the table; the blur saves the edit as usual. */
payloadNode.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && event.target instanceof HTMLTextAreaElement) {
    event.preventDefault();
    focusSelectedRow();
  }
});

payloadNode.addEventListener("click", (event) => {
  if (toggleInclude(event)) {
    return;
  }

  const job = selectedJob(state);
  if (job && closestData(event, "data-revert-payload")) {
    edits = revertPayload(edits, job.id);
    render();
  } else if (job && closestData(event, "data-toggle-poison")) {
    overrides = togglePoison(report, overrides, job.id);
    applyFilter();
  } else if (job && closestData(event, "data-reveal-payload")) {
    revealed.add(job.id);
    render();
    payloadNode.querySelector<HTMLTextAreaElement>("[data-payload-editor]")?.focus();
  } else if (job && closestData(event, "data-hide-payload")) {
    revealed.delete(job.id);
    render();
  }
});

redactToggle.addEventListener("change", () => {
  redacting = redactToggle.checked;
  revealed = new Set();
  render();
});

compareNode.addEventListener("click", (event) => {
  if (closestData(event, "data-close-compare")) {
    closeComparison();
    return;
  }
  if (comparison && closestData(event, "data-swap-compare")) {
    comparison = buildComparison(comparison.name, comparison.other, !comparison.swapped);
    showComparison();
    return;
  }
  const jobId = closestData(event, "data-compare-job")?.dataset.compareJob;
  if (jobId !== undefined) {
    closeComparison();
    focusJob(jobId, false);
  }
});

compareInput.addEventListener("change", () => {
  const file = compareInput.files?.[0];
  if (file) {
    openCompareFile(file);
  }
  compareInput.value = "";
});

sessionInput.addEventListener("change", () => {
  const file = sessionInput.files?.[0];
  if (file) {
    openSessionFile(file);
  }
  sessionInput.value = "";
});

input.addEventListener("change", () => {
  const file = input.files?.[0];
  if (file) {
    loadFile(file);
  }
});

dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("is-hot");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("is-hot");
});

dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("is-hot");
  if (!(event instanceof DragEvent)) {
    return;
  }
  const file = event.dataTransfer?.files[0];
  if (file) {
    loadFile(file);
  }
});

render();
refreshSessions();
