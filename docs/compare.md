# Compare

Compare answers "did the redrive work?" Load yesterday's dump and triage it as usual. Then open today's dump of the same DLQ with **Compare with…** to see what is new, what is gone, and what is still failing. The logic lives in `src/compare.ts`.

## Which Side Is Which

The dump loaded in the workbench is the **earlier** one, and the file opened for compare is the **later** one. If you opened them the other way round, **Swap** flips the direction. That turns new into gone and gone into new. Nothing else is recomputed.

## How Jobs Are Matched

Jobs are paired one to one, in dump order, in two passes:

1. **By id.** A job with the same id in both dumps is still failing. Ids that repeat inside a dump pair off copy by copy, so no copy is silently dropped.
2. **By queue and payload,** but only for jobs that found no id match. SQS and Sidekiq both give a message a new id when it is redriven, so an identical payload on the same queue counts as the same job failing again. These rows are tagged `was <old id>`. JSON payloads are compared canonically, so key order and whitespace do not matter. Plain-text payloads are compared trimmed.

Anything left over in the later dump is **new**. Anything left over in the earlier dump is **gone**: it was retried successfully, deleted, or it expired from the DLQ.

Two jobs with the same payload on the same queue are indistinguishable once their ids differ. If ten identical messages became eight, compare reports eight still failing and two gone. It cannot know which two.

## The View

- **Totals:** new, gone, and still failing, with how many of the still-failing jobs were redriven under a new id.
- **Per error group:** before and after counts, the change, and new and gone counts. Groups use the same keys as the sidebar. A job whose error changed between dumps is counted under its latest error.
- **Lists:** still failing (open by default), new, and gone. Each list shows the first 50 jobs; the totals above stay exact. Still-failing rows show attempts before → after.

Rows for jobs in the loaded dump are links. Clicking one closes compare and selects that job in triage. The payload stays masked if redaction is on.

## Read-Only

Compare never changes edits, poison flags, the retry batch, sessions, or exports. The second dump lives only in memory. It is dropped when compare is closed or another dump is loaded. Filters are ignored: compare always uses every job in both dumps.

## Edge Cases

- **Same dump twice:** everything is still failing under the same id, and the view says so.
- **Different producers** (an SQS dump against a generic one): ids are namespaced differently and never match. Only identical payloads pair up. The status line warns.
- **A drained queue:** a dump that is an empty JSON array (`[]`) compares fine, and every job shows as gone. A zero-byte file, or JSONL with no records, is refused the same way as on load (see [load-errors.md](load-errors.md)).

## Trying It

Load `samples/generic/orders.jsonl`, then **Compare with…** `samples/generic/orders-after.jsonl`. It should show 2 new, 1 gone, and 2 still failing, one of them redriven as `job-7`.
