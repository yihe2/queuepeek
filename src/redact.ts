import type { Job } from "./types";

export const REDACTED = "[redacted]";

/** Compared against the key lowercased with separators removed, so `api_key`, `apiKey`, and `API-Key` all match. */
const SECRET_SUFFIXES = [
  "password",
  "passwd",
  "pwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "credential",
  "credentials",
  "privatekey",
  "accesskey",
  "cookie",
  "cvv",
  "cvc",
  "cardnumber",
  "ssn",
];

/** Too short to match as a suffix without hitting ordinary keys (`author`, `spin`). */
const SECRET_EXACT = ["auth", "pin"];

const CREDENTIAL_IN_TEXT = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;

export function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (normalized === "") {
    return false;
  }
  return SECRET_EXACT.includes(normalized) || SECRET_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export type Redaction = {
  value: unknown;
  /** Where something was hidden, e.g. `$.customer.password` or `$.Message(json).token`. */
  paths: string[];
};

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return (trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"));
}

function redactString(text: string, path: string): Redaction {
  // SNS envelopes and some job args carry a whole JSON document as a string.
  if (looksLikeJson(text)) {
    try {
      const inner = redactValue(JSON.parse(text), `${path}(json)`);
      if (inner.paths.length > 0) {
        return { value: JSON.stringify(inner.value), paths: inner.paths };
      }
      return { value: text, paths: [] };
    } catch {
      // Not JSON after all; fall through to the text scan.
    }
  }
  const scrubbed = text.replace(CREDENTIAL_IN_TEXT, `$1 ${REDACTED}`);
  return { value: scrubbed, paths: scrubbed === text ? [] : [path] };
}

/** Returns a redacted copy; the input is never modified. */
export function redactValue(value: unknown, path = "$"): Redaction {
  if (typeof value === "string") {
    return redactString(value, path);
  }
  if (Array.isArray(value)) {
    const paths: string[] = [];
    const items = value.map((item, index) => {
      const result = redactValue(item, `${path}[${index}]`);
      paths.push(...result.paths);
      return result.value;
    });
    return { value: items, paths };
  }
  if (typeof value === "object" && value !== null) {
    const paths: string[] = [];
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (isSecretKey(key) && item !== null && item !== "") {
        copy[key] = REDACTED;
        paths.push(childPath);
      } else {
        const result = redactValue(item, childPath);
        copy[key] = result.value;
        paths.push(...result.paths);
      }
    }
    return { value: copy, paths };
  }
  return { value, paths: [] };
}

export type RedactedPayload = {
  /** Indented, for the payload pane. */
  pretty: string;
  /** One line, for table previews. */
  compact: string;
  paths: string[];
};

function fromValue({ value, paths }: Redaction): RedactedPayload {
  return { pretty: JSON.stringify(value, null, 2), compact: JSON.stringify(value), paths };
}

/** For text that may or may not be JSON, such as an edited payload. */
export function redactText(text: string): RedactedPayload {
  try {
    return fromValue(redactValue(JSON.parse(text)));
  } catch {
    const { value, paths } = redactString(text, "$");
    return { pretty: String(value), compact: String(value), paths };
  }
}

export function redactPayload(job: Job): RedactedPayload {
  if (job.payload === undefined || job.payload === null || typeof job.payload === "string") {
    const { value, paths } = redactString(job.payloadText, "$");
    return { pretty: String(value), compact: String(value), paths };
  }
  return fromValue(redactValue(job.payload));
}
