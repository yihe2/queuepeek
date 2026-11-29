# Redaction

Dead-letter payloads often carry the very things that should not be on a shared screen: API keys in webhook headers, passwords in signup jobs, card data in billing retries. Queuepeek hides them by default while you triage. The rules live in `src/redact.ts`.

## On Screen

**Redact secrets** in the top bar is on whenever the page loads.

- The table's payload column shows the redacted payload.
- When a selected job has secrets, the payload pane shows a read-only redacted copy and lists where the secrets were found (`$.headers.Authorization`, `$.Message(json).token`).
- **Reveal to edit** shows the real payload in the editor for that job only. **Hide** masks it again.
- Turning the toggle off shows every payload as is. Loading a new dump, or flipping the toggle, hides every revealed job again.

Masked payloads cannot be edited. Editing the redacted text would write `[redacted]` back into the payload. Jobs with an edit are masked using the edited text, so a secret pasted into an edit stays hidden too.

## What Is Scrubbed

**Secret keys.** If a key looks like a secret, its whole value is replaced with `"[redacted]"`, at any depth, including inside arrays. This happens even when the value is an object. Keys are compared lowercased with separators removed, so `api_key`, `apiKey`, and `API-Key` are treated the same. A key counts as a secret when it:

- ends in `password`, `passwd`, `pwd`, `secret`, `token`, `apikey`, `authorization`, `credential(s)`, `privatekey`, `accesskey`, `cookie`, `cvv`, `cvc`, `cardnumber`, or `ssn`, or
- is exactly `auth` or `pin`.

`auth` and `pin` must match exactly because, as suffixes, they would catch `author` and `spin`.

**JSON inside strings.** A string that parses as a JSON object or array is redacted the same way. The path is marked `(json)`. This covers SNS `Message` bodies and job arguments that were serialized twice. A JSON string with nothing secret inside is left exactly as dumped.

**Credentials in text.** Any string value, including a plain-text payload, has `Bearer <credential>` and `Basic <credential>` replaced with `Bearer [redacted]`. A credential must be at least eight characters, so "Basic plan" survives.

Empty strings and `null` under a secret key are left visible. They tell you the field was missing, which is often the bug.

## What Is Not Scrubbed

- Secrets under keys that do not look secret, such as `{"note": "pw is hunter2"}` or `{"x-api": "..."}`.
- Bare credentials with no `Bearer`/`Basic` prefix, such as an AWS key sitting in a URL query string.
- Error messages, queue names, and vendor fields (receipt handles, job ids). Only payloads are scanned.
- Session files. They hold edited payloads unredacted, so treat a downloaded session like the dump itself.

Redaction lowers the risk of exposing secrets during screen sharing. It is not a data-loss-prevention tool. If a dump may hold real customer secrets, keep it off shared machines whether or not redaction is on.

## Exports

Exports are exact unless you ask otherwise. **Redact files** in the export bar scrubs the leftover and poison files with the same rules, and those files are marked `"redacted": true`. Such a file is fine to attach to a ticket, but it cannot be used to put messages back.

The retry file is never redacted, even with the box ticked. Replaying it would send `[redacted]` to the consumer in place of the real token.

## Trying It

Load `samples/generic/secrets.jsonl`. It holds a Bearer header, a password and API key, card data, a Basic credential in free text, and a password inside a JSON string. Every value is fake. The last job has `author` and `tokens_used` keys, which should stay visible.
