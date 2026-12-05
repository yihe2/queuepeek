# Fixtures

Put dump files under `samples/<producer>/`. Drop any of them on the workbench to check a loader by hand; the tests build their own records inline so fixtures can change without breaking them.

## Layout

```text
samples/
  generic/     canonical JSON / JSONL
  sqs/         SQS ReceiveMessage-style JSON
  sidekiq/     Sidekiq dead-set JSON
  redis/       Redis list exports (arrays of JSON strings)
```

## Adding A Fixture

1. Choose the producer folder. If the file is not vendor-shaped, use `generic/`.
2. Keep dumps small. A handful of jobs is enough; large files belong in `samples/large/` later if we need perf cases.
3. Prefer realistic keys (`orderId`, `template`) but no live secrets. Use `ops@example.com`, not a real mailbox, and fake receipt handles. When a fixture needs a secret, make the fake obvious (`FAKE-`, `not-a-real-`) and use the Stripe test card `4242424242424242`.
4. If the dump is supposed to fail format detection, name it `mixed.*` or `invalid.*` and say why in a sibling `.md` note.
5. JSONL: one record per line, no trailing comma, blank lines allowed.

## Current Files

- `generic/orders.jsonl` — three failed jobs, two of them the same payload (poison-rule bait later)
- `generic/orders-after.jsonl` — the same DLQ a day after `orders.jsonl`, for compare: `job-1` still failing, `job-2` gone, `job-3` redriven as `job-7` (same payload, keys reordered on purpose), and two new failures. Load `orders.jsonl`, then **Compare with…** this file: 2 new, 1 gone, 2 still failing (1 redriven)
- `generic/tiny.json` — a one-element JSON array for the array loader
- `generic/secrets.jsonl` — six jobs carrying obviously fake secrets for demoing redaction: a Bearer header (twice, so it also trips the repeat rule), a password and API key, a card number and CVC, a Basic credential in free text plus a password inside a JSON string, and one clean job whose `author` and `tokens_used` keys must not be hidden. Every value is made up; keep it that way
- `sqs/orders-dlq.json` — four DLQ messages: two identical Lambda timeouts, one SNS-wrapped refund event, one plain-text body with no source queue
- `sidekiq/dead-set.json` — four dead jobs: two identical ActiveJob `OrderSyncJob` timeouts, an SMTP auth failure, and an import worker with retries disabled
- `redis/orders-list.json` — three generic order failures stored as JSON strings, one with a high attempt count
