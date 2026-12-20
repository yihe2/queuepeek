# Decision: Vendor-Shaped Exports

**Kept:** SQS `send-message-batch` input. **Cut:** the SQS move task and the Sidekiq retry file. The generic retry file stays the primary export.

## Question

The generic retry file ([export.md](export.md)) needs a short script to replay. Could Queuepeek write files the vendor's own tools read directly, without adding SDK calls or credentials to the browser? Three shapes were spiked, each with tests, then judged on one rule: is it useful offline, for a *selected, edited* batch?

## SQS `StartMessageMoveTask`: cut

The spike built `aws sqs start-message-move-task --cli-input-json` input from the DLQ ARN and the `DeadLetterQueueSourceArn` of the jobs.

A move task redrives the **whole DLQ**. It cannot take a list of messages and cannot change a body. Everything Queuepeek is for (choosing jobs, fixing payloads, holding poison back) is ignored. Worse, it would move the poison messages the operator just set aside. The only "export" is three fields an operator can type faster than they can download a file. It also needs the DLQ ARN, which is not in a `ReceiveMessage` dump.

If the whole queue should go back unchanged, use the console's **Start DLQ redrive**. Queuepeek has nothing to add.

## SQS `SendMessageBatch`: kept

The spike chunked the retry batch into `--entries` arrays of 10. That maps one to one onto what Queuepeek produces: chosen jobs, edited bodies. The AWS CLI reads it with a shell loop. Hardening for the kept version:

- size-aware chunking (256 KiB per call), and refusal of single bodies SQS would reject
- valid, unique entry ids
- FIFO group ids kept, with fresh deduplication ids
- SNS envelopes kept, with edits placed back inside them
- one batch list per source queue

It reuses the retry file's checks, so it can never carry a broken edit the retry file would refuse.

## Sidekiq Retry Hashes: cut

The spike rebuilt each job hash for a push onto `queue:<name>`: failure keys stripped, a new `jid`, edited arguments put back inside the ActiveJob wrapper. It worked for the tests, and that was the problem. Getting it right in general means re-implementing Sidekiq internals offline:

- ActiveJob's own `job_id` and `executions` live inside the wrapper. Copying them makes the retry look like the failed run, and resetting them means guessing ActiveJob's serialization rules (`_aj_globalid`, `_aj_symbol_keys`, and so on) per Rails version.
- Unique-job and batch middleware (Sidekiq Enterprise, `sidekiq-unique-jobs`) keep state in Redis that a raw push skips.
- Pushing still needs Redis access and a script, at which point `Sidekiq::DeadSet.new.find_job(jid)&.retry` with the edited args is shorter and correct.

The generic retry file already carries the `jid`, `class`, and queue (see the vendor ids in [export.md](export.md)), which is what that script needs.

## Not Considered

Live calls (`SendMessage`, `DeleteMessage`, a Redis client) stay out of scope for v1. They would put credentials in a browser tab, and Queuepeek's promise is that a dump never leaves it.
