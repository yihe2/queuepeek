import { describe, expect, it } from "vitest";

import { isSecretKey, REDACTED, redactPayload, redactText, redactValue } from "../src/redact";
import { makeJob } from "./job-factory";

describe("isSecretKey", () => {
  it("matches common secret names in any casing or separator style", () => {
    for (const key of ["password", "Password", "db_password", "apiKey", "API-Key", "accessToken", "client_secret"]) {
      expect(isSecretKey(key)).toBe(true);
    }
  });

  it("leaves ordinary keys alone", () => {
    for (const key of ["author", "orderId", "spin", "keyboard", "tokens_used", "passenger"]) {
      expect(isSecretKey(key)).toBe(false);
    }
  });
});

describe("redactValue", () => {
  it("hides secret values and reports where", () => {
    const result = redactValue({ user: "ada", password: "hunter2", profile: { apiKey: "k-123", city: "Ottawa" } });

    expect(result.value).toEqual({ user: "ada", password: REDACTED, profile: { apiKey: REDACTED, city: "Ottawa" } });
    expect(result.paths).toEqual(["$.password", "$.profile.apiKey"]);
  });

  it("does not modify the input", () => {
    const input = { token: "abc" };
    redactValue(input);

    expect(input.token).toBe("abc");
  });

  it("walks arrays and names the index", () => {
    const result = redactValue({ items: [{ sku: "a" }, { sku: "b", token: "t-1" }] });

    expect(result.paths).toEqual(["$.items[1].token"]);
    expect(result.value).toEqual({ items: [{ sku: "a" }, { sku: "b", token: REDACTED }] });
  });

  it("hides a whole object stored under a secret key", () => {
    const result = redactValue({ credentials: { user: "svc", pass: "x" } });

    expect(result.value).toEqual({ credentials: REDACTED });
    expect(result.paths).toEqual(["$.credentials"]);
  });

  it("looks inside JSON documents stored as strings", () => {
    const message = JSON.stringify({ orderId: 7, token: "t-7" });
    const result = redactValue({ Message: message });

    expect(result.paths).toEqual(["$.Message(json).token"]);
    expect(JSON.parse((result.value as { Message: string }).Message)).toEqual({ orderId: 7, token: REDACTED });
  });

  it("keeps a JSON string byte for byte when nothing inside is secret", () => {
    const message = '{ "orderId": 7 }';

    expect(redactValue({ Message: message }).value).toEqual({ Message: message });
  });

  it("scrubs Bearer and Basic credentials inside free text", () => {
    const result = redactValue({ note: "sent Bearer abcdefghij then Basic dXNlcjpwYXNz" });

    expect(result.value).toEqual({ note: `sent Bearer ${REDACTED} then Basic ${REDACTED}` });
    expect(result.paths).toEqual(["$.note"]);
  });

  it("ignores the words Bearer and Basic without a credential", () => {
    expect(redactValue({ note: "Basic plan, bearer of bad news" }).paths).toEqual([]);
  });

  it("leaves empty and null secrets visible, since there is nothing to hide", () => {
    const result = redactValue({ password: "", token: null });

    expect(result.value).toEqual({ password: "", token: null });
    expect(result.paths).toEqual([]);
  });

  it("passes numbers, booleans and null through", () => {
    expect(redactValue([1, true, null]).value).toEqual([1, true, null]);
  });
});

describe("redactPayload", () => {
  it("gives an indented and a one-line form", () => {
    const job = makeJob({ payload: { order: 1, token: "t-9" } });

    expect(redactPayload(job)).toEqual({
      pretty: `{\n  "order": 1,\n  "token": "${REDACTED}"\n}`,
      compact: `{"order":1,"token":"${REDACTED}"}`,
      paths: ["$.token"],
    });
  });

  it("returns clean payloads unchanged", () => {
    const job = makeJob({ payload: { order: 1 } });

    expect(redactPayload(job).paths).toEqual([]);
  });

  it("scans plain-text payloads as text", () => {
    const job = makeJob({ payload: "retry with Bearer abcdefghij", payloadText: "retry with Bearer abcdefghij" });

    expect(redactPayload(job)).toEqual({
      pretty: `retry with Bearer ${REDACTED}`,
      compact: `retry with Bearer ${REDACTED}`,
      paths: ["$"],
    });
  });
});

describe("redactText", () => {
  it("parses JSON text before redacting", () => {
    expect(redactText('{"order": 1, "apiKey": "k"}')).toMatchObject({
      compact: `{"order":1,"apiKey":"${REDACTED}"}`,
      paths: ["$.apiKey"],
    });
  });

  it("falls back to the text scan when the edit is not JSON", () => {
    expect(redactText('{"order": Bearer abcdefghij')).toMatchObject({
      pretty: `{"order": Bearer ${REDACTED}`,
      paths: ["$"],
    });
  });
});
