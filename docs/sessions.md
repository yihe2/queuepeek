# Sessions

Triage of a big DLQ rarely finishes in one sitting. A session saves what you did to a dump so you can close the tab and pick it up later, or hand it to the next on-call.

## What A Session Holds

| Saved | Not saved |
| --- | --- |
| dump file name and fingerprint | the dump itself |
| filters and sort | payloads you did not edit |
| selected group and job | parse issues |
| edited payload text | poison rule results (recomputed on load) |
| retry checkboxes | |
| poison overrides | |

Leaving the dump out keeps sessions small and means a session never becomes a second copy of customer data, except for payloads you edited. Treat a session file like the dump if you edited anything sensitive.

The **fingerprint** is the job count plus a hash of the job ids in order (`src/session/serialize.ts`). The file name is not enough, since export scripts tend to write `dlq.json` every day.

## Saving And Restoring

- **Save session** in the top bar stores the session in the browser (IndexedDB). There is one per dump; saving again replaces it. The newest 20 are kept.
- Loading a dump that has a stored session shows an offer under the drop zone to restore it.
- The **Sessions** list at the bottom of the sidebar shows stored sessions, newest first, with their edit, retry, and override counts. The one for the loaded dump is outlined.
- **Download session** writes the same data to `<dump>.session.<UTC yyyymmdd-hhmm>.json`. **Open session** reads one back. Use files to move a session to another machine or person.

## Restoring Onto A Different Dump

A session restores by job id. When the fingerprint does not match the loaded dump (a newer dump of the same queue, say), Queuepeek still applies what it can:

- edits, retry flags, and overrides for jobs that are still present come back;
- entries for jobs that are gone (redriven or expired since) are skipped and counted;
- a queue or class filter the new dump has no option for is dropped instead of hiding everything;
- the status line says the session came from a different dump and how much was skipped.

## Corrupt Sessions

Every field is checked on the way in (`parseSession`) rather than trusted. A session is refused with a message naming the problem when:

- the file is not JSON, or is not a Queuepeek session at all;
- it was written by a newer version of the format;
- a field is missing or has the wrong type, for example `Session is corrupt: edits[3] is missing or has the wrong type.`

A stored session that no longer parses appears in the Sessions list as unreadable with a **Delete** button. It is never deleted silently, in case it is the only copy of someone's work.

## File Shape

```json
{
  "format": "queuepeek-session",
  "version": 1,
  "source": "orders-dlq.json",
  "fingerprint": "48-9c1e22d0",
  "jobCount": 48,
  "savedAt": "2026-11-21T16:20:00.000Z",
  "filter": { "queue": null, "errorClass": "TimeoutError", "minAttempts": 0, "text": "" },
  "sort": { "key": "attempts", "direction": "desc" },
  "selectedGroupId": "g-3f9b2c7d",
  "selectedJobId": "5f1c2a9e-3b7d-4c11-9a2e-8d4f0b6e71a1",
  "edits": [{ "id": "5f1c2a9e-3b7d-4c11-9a2e-8d4f0b6e71a1", "text": "{\n  \"orderId\": \"ord_1001\"\n}", "included": true }],
  "overrides": [{ "id": "b4a5f3c2e1d0", "mark": "clear" }]
}
```

`text` is `null` for a job that is only ticked for retry, not edited.
