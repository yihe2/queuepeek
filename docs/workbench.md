# Workbench Layout

The workbench is one page with three panes under the top bar and a status line at the bottom.

| Pane | Element | Shows |
| --- | --- | --- |
| Groups | `#groups` | error groups, largest first, with count, masked message, and busiest queues; poison jobs under **Set aside** |
| Stage | `#dropzone`, `#filters`, `#jobs` | drop zone, load errors, parse issues, the filter bar, and the selected group's job table |
| Payload | `#payload` | the selected job's fields, its retry checkbox, and the payload editor |

Each pane scrolls on its own, so a long job table does not push the payload out of view.

## Flow

1. Drop a dump on the stage, or click it to pick a file. With nothing loaded, the stage also shows a short guide and **Try the sample**, which loads the checkout demo from `samples/story/`.
2. The dump is parsed, its producer detected, and its jobs grouped (see [grouping.md](grouping.md)).
3. The largest group is selected, and within it the group's sample job.
4. Clicking a group shows its jobs. Clicking a row shows that job's payload.

After a successful load the drop zone shrinks to a single line. It still accepts a new file.

## Selection

Selection lives in `src/state.ts` as a plain object: the groups, the selected group id, and the selected job id. Every change goes through a function that returns a new state, and `render()` redraws the three panes from it.

Reloading a dump or changing a filter keeps the selected group if a group with the same id still exists, and keeps the selected job if it is still in that group. Group ids depend only on error class and masked message, so this holds across reorderings, re-exports, and filters. Otherwise the largest group and its sample job are selected.

## Filters

The filter bar appears once a dump is loaded. Filters narrow the jobs **before** grouping, so group counts, samples, and order in the sidebar always describe what is visible.

| Filter | Matches |
| --- | --- |
| Queue | one queue, including `(no queue)` |
| Class | one error class (trimmed, as grouping reads it), including `(no error class)` |
| Min attempts | jobs with at least this many attempts |
| Search | case-insensitive text in the job id, error class, error message, or payload |

All active filters must match. The choices in the queue and class lists come from the whole dump, so picking one never removes the others. The count at the right shows how many jobs pass, and **Clear** resets everything. If nothing passes, the table is replaced by a message with a **Clear filters** button.

Filters live in memory only. They reset when a new dump is loaded and are not written to the URL, since queue and class names from a production dump should not end up in browser history.

## Job Table

| Column | Source |
| --- | --- |
| Job | `job.id` |
| Queue | `job.queue`, or `(no queue)` |
| Attempts | `job.attempts` |
| Failed (UTC) | `job.failedAt` to the minute; unreadable values are shown as-is, missing ones as `—` |
| Payload | the payload text on one line, cut at 80 characters |

Rows start in dump order. Clicking **Queue**, **Attempts**, or **Failed (UTC)** sorts ascending, a second click sorts descending, and a third goes back to dump order. Ties keep dump order. Jobs without a readable failure time always sort last. The sort stays in place when you switch groups.

### Keyboard

The table is a single Tab stop: Tab lands on the selected row, or on the first row if none is selected.

| Key | On a row |
| --- | --- |
| ↑ / ↓ | select the previous or next job |
| Page Up / Page Down | move ten rows |
| Home / End | first or last job |
| Space | tick or untick the job for retry |
| Enter | go to the payload editor, or to **Reveal to edit** if the payload is masked |
| Esc (in the editor) | back to the row; the edit is saved as on any blur |

The keys follow the current sort, so ↓ always means the row below.

## Payload Pane

Structured payloads are indented JSON. Payloads that were plain strings, or that could not be parsed, are shown as the original text.

The payload is editable. Changes are saved when the editor loses focus, and checked at the same time:

- A payload that arrived as JSON must stay valid JSON. Broken JSON is kept, so you can finish fixing it, but it is outlined in red with the parser's message underneath and counted as invalid.
- A plain-text payload accepts any text.
- Typing the payload back to exactly the original clears the edit.

**Revert** throws the edit away and shows the original again. Edits are kept beside the parsed jobs, never written into them, so revert always gets back the bytes that were in the dump. Edited rows carry an `edited` tag in the table.

## Retry Batch

Each job has an **Include in retry batch** checkbox, both in the table's first column and above the editor. **Include all** in the table header adds every job currently shown in the group, except poison jobs (see [poison.md](poison.md)); with a filter active that means only the jobs that pass it. Once every eligible job is in, the button becomes **Exclude all**.

The top bar counts jobs in the batch, edited jobs, and edited payloads that are invalid. Taking a job out of the batch keeps its edit, and editing or reverting keeps its checkbox.

Edits and the batch live in memory and are cleared when a new dump is loaded, unless you save a session first (see [sessions.md](sessions.md)). The **Export** buttons in the top bar write the batch, the poison jobs, and the leftovers to files; see [export.md](export.md).

Payloads with passwords, tokens, and similar fields are masked until you click **Reveal to edit** on a job, or turn off **Redact secrets** in the top bar. See [redaction.md](redaction.md) for what is and is not caught.

**Compare with…** opens a later dump of the same queue in place of the job table, read-only, to show what is new, gone, and still failing since the loaded dump. See [compare.md](compare.md).

## Load Errors

If a dump cannot be read (bad JSON, an unknown wrapper, or mixed producers), the error replaces the job table, the groups are cleared, and the drop zone returns to full size. Messages are listed in [load-errors.md](load-errors.md). Individual bad records do not count as load errors; they are skipped and listed under the drop zone.

## Escaping

Everything that comes from a dump is escaped before it reaches `innerHTML` (`src/ui/escape.ts`). Dumps are untrusted input: payloads and error messages regularly contain HTML, and a dead-letter queue is where a malicious payload would end up.
