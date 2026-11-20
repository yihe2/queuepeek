import type { SessionList, SessionSummary } from "../session/store";
import { escapeHtml } from "./escape";
import { plural, shortTime } from "./format";

function counts(session: SessionSummary): string {
  const parts = [`${session.edited} edited`, `${session.included} in retry`];
  if (session.overrides > 0) {
    parts.push(plural(session.overrides, "override"));
  }
  return parts.join(" · ");
}

function renderSession(session: SessionSummary, currentKey: string | null, dumpLoaded: boolean): string {
  const key = escapeHtml(session.key);
  const current = session.key === currentKey;
  const restoreTitle = !dumpLoaded
    ? "Load the dump first"
    : current
      ? "Saved for this dump"
      : "Saved for a different dump; only matching job ids will apply";

  return `
    <li class="session${current ? " is-current" : ""}">
      <strong>${escapeHtml(session.source || "(unnamed dump)")}</strong>
      <span>${escapeHtml(shortTime(session.savedAt))} UTC · ${plural(session.jobCount, "job")}</span>
      <span>${counts(session)}</span>
      <span class="session-actions">
        <button type="button" data-restore-session="${key}" title="${restoreTitle}"${dumpLoaded ? "" : " disabled"}>Restore</button>
        <button type="button" data-delete-session="${key}">Delete</button>
      </span>
    </li>`;
}

export function renderSessionList(
  container: Element,
  list: SessionList,
  currentKey: string | null,
  dumpLoaded: boolean,
): void {
  if (list.sessions.length === 0 && list.corrupt.length === 0) {
    container.innerHTML = `<h2>Sessions</h2><p class="empty">No saved sessions.</p>`;
    return;
  }

  const corrupt =
    list.corrupt.length === 0
      ? ""
      : `
    <li class="session is-corrupt">
      <span>${plural(list.corrupt.length, "stored session")} could not be read.</span>
      <span class="session-actions">
        ${list.corrupt.map((key) => `<button type="button" data-delete-session="${escapeHtml(key)}">Delete</button>`).join("")}
      </span>
    </li>`;

  container.innerHTML = `
    <h2>Sessions</h2>
    <ul class="session-list">
      ${list.sessions.map((session) => renderSession(session, currentKey, dumpLoaded)).join("")}
      ${corrupt}
    </ul>`;
}
