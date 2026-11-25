import { describe, expect, it } from "vitest";

import { isSecretKey, REDACTED, redactPayload, redactValue } from "../src/redact";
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
});
