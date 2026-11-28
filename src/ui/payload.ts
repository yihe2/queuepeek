import { checkPayload, isEdited, isIncluded, payloadText, type Edits } from "../edits";
import type { PoisonMark } from "../poison";
import type { Job } from "../types";
import { escapeHtml } from "./escape";
import { queueName, shortTime } from "./format";

const MIN_ROWS = 6;
const MAX_ROWS = 30;

/** Indented JSON when the payload is structured; the original text otherwise. */
export function prettyPayload(job: Job): string {
  if (job.payload === undefined || job.payload === null || typeof job.payload === "string") {
    return job.payloadText;
  }
  try {
    return JSON.stringify(job.payload, null, 2) ?? job.payloadText;
  } catch {
    return job.payloadText;
  }
}

function errorLine(job: Job): string {
  if (job.errorClass === "") {
    return job.errorMessage === "" ? "—" : job.errorMessage;
  }
  return job.errorMessage === "" ? job.errorClass : `${job.errorClass}: ${job.errorMessage}`;
}

export type PoisonView = {
  poison: boolean;
  /** What the rules said, even when an override disagrees. */
  reasons: string[];
  mark: PoisonMark | undefined;
};

function renderPoison(view: PoisonView): string {
  const reasons =
    view.reasons.length === 0 ? "" : `<ul>${view.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>`;
  let note = "";
  if (view.mark === "poison") {
    note = "Marked as poison by hand.";
  } else if (view.mark === "clear") {
    note = "Rules flagged this job; cleared by hand.";
  }

  return `
    <section class="poison-box${view.poison ? " is-poison" : ""}">
      <div class="poison-head">
        <strong>${view.poison ? "Poison" : "Not poison"}</strong>
        <button type="button" class="revert" data-toggle-poison>${view.poison ? "Not poison" : "Mark as poison"}</button>
      </div>
      ${reasons}
      ${note === "" ? "" : `<p>${note}</p>`}
    </section>`;
}

export type SecretView = {
  /** Where secrets were found; empty when the payload has none. */
  paths: string[];
  /** Redacted text to show read-only, or `null` when the payload is revealed (or redaction is off). */
  masked: string | null;
};

const MAX_LISTED_PATHS = 4;

function listPaths(paths: string[]): string {
  const shown = paths.slice(0, MAX_LISTED_PATHS).map((path) => `<code>${escapeHtml(path)}</code>`);
  const more = paths.length > MAX_LISTED_PATHS ? ` and ${paths.length - MAX_LISTED_PATHS} more` : "";
  return `${shown.join(", ")}${more}`;
}

function renderMasked(job: Job, edits: Edits, secrets: SecretView & { masked: string }): string {
  return `
    <div class="secret-note">
      <span>${secrets.paths.length === 1 ? "1 secret hidden" : `${secrets.paths.length} secrets hidden`}: ${listPaths(secrets.paths)}</span>
      <button type="button" class="revert" data-reveal-payload>Reveal to edit</button>
    </div>
    <pre class="payload is-redacted"><code>${escapeHtml(secrets.masked)}</code></pre>
    ${isEdited(edits, job.id) ? `<p class="secret-hint">This payload has an edit; reveal it to see or change the edit.</p>` : ""}`;
}

export function renderPayload(
  container: Element,
  job: Job | null,
  edits: Edits,
  poison: PoisonView,
  secrets: SecretView,
): void {
  if (!job) {
    container.innerHTML = `<p class="empty">Select a job to see its payload.</p>`;
    return;
  }

  const fields: [string, string][] = [
    ["Id", job.id],
    ["Queue", queueName(job.queue)],
    ["Attempts", String(job.attempts)],
    ["Failed", shortTime(job.failedAt)],
    ["Error", errorLine(job)],
  ];
  const text = payloadText(edits, job.id, prettyPayload(job));
  const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, text.split("\n").length + 1));
  const head = `
    <dl class="job-fields">
      ${fields.map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join("")}
    </dl>
    ${renderPoison(poison)}
    <label class="include">
      <input type="checkbox" data-include-job="${escapeHtml(job.id)}"${isIncluded(edits, job.id) ? " checked" : ""} />
      Include in retry batch
    </label>`;

  if (secrets.masked !== null) {
    container.innerHTML = head + renderMasked(job, edits, { ...secrets, masked: secrets.masked });
    return;
  }

  const revealed =
    secrets.paths.length === 0
      ? ""
      : `<div class="secret-note is-revealed">
          <span>Showing ${secrets.paths.length === 1 ? "1 secret" : `${secrets.paths.length} secrets`} for this job.</span>
          <button type="button" class="revert" data-hide-payload>Hide</button>
        </div>`;

  container.innerHTML = `
    ${head}
    ${revealed}
    <div class="editor-head">
      <span class="editor-state" data-editor-state></span>
      <button type="button" class="revert" data-revert-payload hidden>Revert</button>
    </div>
    <textarea class="payload" data-payload-editor rows="${rows}" spellcheck="false" aria-label="Payload">${escapeHtml(text)}</textarea>
    <p class="payload-error" data-payload-error role="alert" hidden></p>`;

  showPayloadCheck(container, job, edits);
}

/** Updates the edited marker and validation message without replacing the textarea, so focus and caret survive. */
export function showPayloadCheck(container: Element, job: Job, edits: Edits): void {
  const check = checkPayload(job, payloadText(edits, job.id, prettyPayload(job)));
  const edited = isEdited(edits, job.id);
  const error = container.querySelector("[data-payload-error]");

  container.querySelector("[data-payload-editor]")?.classList.toggle("is-invalid", !check.ok);
  if (error) {
    error.textContent = check.ok ? "" : check.message;
    error.toggleAttribute("hidden", check.ok);
  }
  const state = container.querySelector("[data-editor-state]");
  if (state) {
    state.textContent = edited ? "Edited" : "Original";
    state.classList.toggle("is-edited", edited);
  }
  container.querySelector("[data-revert-payload]")?.toggleAttribute("hidden", !edited);
}
