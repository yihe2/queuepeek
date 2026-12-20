# Queuepeek

Queuepeek is a local workbench for dead-letter and failed-job dumps. Load a JSON or JSONL export, normalize it, group failures, edit retry payloads, and mark poison messages — without connecting to a live broker.

## What It Does

Queue workers fail in bulk: the same `NullPointerException`, the same malformed order id, a payload that can never succeed. The usual tools either retry everything or make you grep a 200 MB export.

Queuepeek is for the offline dump you already have:

- SQS dead-letter `ReceiveMessage` / export JSON
- Sidekiq dead-set style records
- Redis list / hash dumps of job JSON
- generic JSONL with `payload`, `error`, and `attempts`

It does **not** talk to AWS, Redis, or Sidekiq in v1. You bring a file; you leave with a triage session and a retry batch.

## Features

- detect dump format and map records onto a canonical job model
- group by error class / message
- inspect and edit payloads before export
- flag poison messages (high receive count, identical payload that always fails)
- filter by queue, class, attempt count, and time
- export a retry JSON batch and a leftover DLQ slice, plus `aws sqs send-message-batch` input for SQS dumps
- keep sessions on the machine (no account, no backend)

## Out Of Scope For v1

- live `ReceiveMessage` / `DeleteMessage` against AWS
- pushing retries back onto a real queue
- multi-user review
- a hosted SaaS

## Stack

- TypeScript
- Vite
- Vitest for parsers, grouping, and poison rules
- IndexedDB (or localStorage until payloads get large)

## Repository Shape

```text
queuepeek/
  src/
  public/
  samples/
  docs/
  tests/
  index.html
  package.json
```

## Getting Started

```text
npm install
npm run dev
npm test
```

`npm run dev` opens the workbench. Drop a JSON or JSONL dump on the stage, or click **Try the sample** for a checkout DLQ demo. Then pick an error group on the left and click a job to read its payload. The table also works from the keyboard.

The same build is published to GitHub Pages on every push to `master`. It still runs entirely in the browser; see [docs/deploy.md](docs/deploy.md).

Setup notes: [docs/setup.md](docs/setup.md). Fixture layout: [docs/fixtures.md](docs/fixtures.md). Loader behavior: [docs/load-errors.md](docs/load-errors.md). Vendor mappings: [docs/adapters.md](docs/adapters.md). How failures are grouped: [docs/grouping.md](docs/grouping.md). Workbench panes: [docs/workbench.md](docs/workbench.md). Poison rules: [docs/poison.md](docs/poison.md). Export files: [docs/export.md](docs/export.md). Sessions: [docs/sessions.md](docs/sessions.md). Redaction: [docs/redaction.md](docs/redaction.md). Compare: [docs/compare.md](docs/compare.md). Deploy: [docs/deploy.md](docs/deploy.md).

## Status

The core workbench is feature-frozen: load a dump (SQS, Sidekiq, Redis, or generic JSON), group failures by error, filter and sort jobs, edit payloads with revert, and pick jobs for a retry batch. Poison detection (attempt threshold, repeated identical failures, manual override) keeps hopeless jobs out of that batch. When triage is done, the dump exports as three JSON files (retry, poison, leftover) that together cover every job. Sessions save filters, edits, and flags in the browser or to a file, so triage can stop and resume. Passwords, tokens, and similar fields are hidden on screen until a job is revealed, and exports stay exact unless you ask for a redacted copy. A second dump can be opened next to the first to see which failures are new, which are gone, and which are still failing, including messages redriven under a new id. The app builds to a static site that deploys to GitHub Pages, opens with a short guide and a sample dump, and the job table can be driven from the keyboard. For SQS dumps, the retry batch can also be written as `send-message-batch` input for the AWS CLI. Other vendor-shaped exports were tried and cut ([docs/vendor-exports.md](docs/vendor-exports.md)). Remaining work before 1.0 is large-dump performance, small fixes, and release prep.
