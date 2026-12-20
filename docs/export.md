# Export Files

Queuepeek never talks to a broker. When triage is done it writes JSON files that a redrive script, a ticket, or the next on-call can act on.

## Three Files

Each job in the dump lands in exactly one file (`src/export/partition.ts`):

| File | Holds | Payload |
| --- | --- | --- |
| retry | jobs ticked **Include in retry batch**, poison or not | edited payload if there is one, else the original |
| poison | poison jobs that are not ticked | original |
| leftover | everything else | original |

Together they account for the whole dump, so nothing gets retried twice or silently dropped. Poison and leftover describe what is still sitting in the DLQ, so they always carry the payload exactly as dumped, even when an edit exists.

The buttons in the top bar show how many jobs each file would hold and are disabled when it would be empty. Filters do not change what is exported; a job hidden by a filter still lands in its file.

## Shape

```json
{
  "format": "queuepeek-export",
  "version": 1,
  "kind": "retry",
  "source": "orders-dlq.json",
  "exportedAt": "2026-11-13T19:42:00.000Z",
  "redacted": false,
  "count": 1,
  "records": [
    {
      "id": "5f1c2a9e-3b7d-4c11-9a2e-8d4f0b6e71a1",
      "queue": "orders-dlq",
      "producer": "sqs",
      "payload": { "orderId": "ord_1001", "retry": true },
      "edited": true,
      "attempts": 4,
      "errorClass": "TimeoutError",
      "errorMessage": "Task timed out after 30.00 seconds",
      "failedAt": "2026-11-09T22:10:00.000Z",
      "vendor": { "messageId": "5f1c2a9e-3b7d-4c11-9a2e-8d4f0b6e71a1", "receiptHandle": "AQEB..." }
    }
  ]
}
```

- `payload` is JSON when the job's payload arrived as JSON, and a string when it arrived as plain text. Edited JSON is parsed back, so the file never holds JSON-inside-a-string.
- `redacted` is `true` only for a poison or leftover file written with **Redact files** ticked. Those payloads have secrets replaced (see [redaction.md](redaction.md)) and cannot be replayed. A retry file is never redacted.
- The error fields are the original failure, even next to an edited payload, so whoever runs the retry knows what it is meant to fix.
- `version` changes only if a field is removed or changes meaning. New fields may be added within version 1.

## Vendor Ids

`vendor` holds the fields a script needs to find or delete the original message (`src/export/vendor.ts`):

| Producer | Fields |
| --- | --- |
| SQS | `messageId`, `receiptHandle`, `md5OfBody` |
| Sidekiq | `jid`, `class` (as enqueued, so the ActiveJob wrapper rather than the wrapped job), `queue` |
| Redis, generic | none; use `id` |

Fields missing from the dump are left out rather than written as empty strings.

Receipt handles expire with the visibility timeout, so one from an old dump may no longer work for `DeleteMessage`. `md5OfBody` describes the original body; it will not match an edited payload.

## Refused Exports

A retry export is refused if any ticked job has an edited JSON payload that no longer parses. The status line names the jobs, and the workbench jumps to the first one with the editor focused. Fix the JSON or revert it, then export again. Poison and leftover exports are never refused, since they do not include edits.

## File Names

`<dump name>.<kind>.<UTC yyyymmdd-hhmm>.json`, for example `orders-dlq.retry.20261113-1942.json`. Spaces and other awkward characters in the dump name become `-`.

## SQS Batches

For SQS dumps, **SQS batches** in the top bar writes the same jobs as the retry file. The jobs are shaped as input for `aws sqs send-message-batch`, in `src/export/sqs-batch.ts`.

```json
{
  "format": "queuepeek-sqs-batches",
  "version": 1,
  "source": "orders-dlq.json",
  "exportedAt": "2026-12-19T23:30:00.000Z",
  "count": 12,
  "queues": [
    {
      "queue": "orders",
      "count": 12,
      "batches": [
        [{ "Id": "5f1c2a9e-3b7d-4c11-9a2e-8d4f0b6e71a1", "MessageBody": "{\"orderId\":\"ord_1001\"}" }],
        [{ "Id": "…", "MessageBody": "…" }]
      ]
    }
  ]
}
```

- **Batches:** at most 10 entries each, and under 256 KiB of bodies. These are the `SendMessageBatch` limits. A single body over 256 KiB refuses the export, the same way a broken edit does.
- **Bodies:** an unedited message is sent byte for byte as dumped, including its SNS envelope if it had one. An edited JSON message is sent compact. An edited SNS message goes back inside its original envelope; the envelope's `Signature` will no longer match, which matters only if the consumer verifies it.
- **FIFO queues:** the original `MessageGroupId` is kept, and `MessageDeduplicationId` is set to `<Id>-retry`. Without that, SQS could drop the retry as a duplicate of the original send.
- **What is not copied:** message attributes, and the queue URL, which is not in the dump. Batches are grouped by the source queue name read from `DeadLetterQueueSourceArn`. Supply the URL when sending:

```text
jq -c '.queues[] | select(.queue == "orders") | .batches[]' orders-dlq.sqs-batches.20261219-2330.json |
  while read -r entries; do
    aws sqs send-message-batch --queue-url "$ORDERS_QUEUE_URL" --entries "$entries"
  done
```

`send-message-batch` can partly fail: check `Failed` in each response. Delete the originals from the DLQ only after their copies are accepted. The `vendor.receiptHandle` in the retry file identifies them.

Why this shape and not others: see [vendor-exports.md](vendor-exports.md).
