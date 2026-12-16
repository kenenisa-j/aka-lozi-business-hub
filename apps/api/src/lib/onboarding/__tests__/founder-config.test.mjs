import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "../../auth/supabase-request.ts";
import {
  assertConfiguredFounder,
  getConfiguredFounderInput,
} from "../founder-config.ts";

const FOUNDER_IDS = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
];

test("founder onboarding uses the three server-configured identities", () => {
  const input = getConfiguredFounderInput(FOUNDER_IDS.join(", "));

  assert.deepEqual(
    input.founders.map(({ userId }) => userId),
    FOUNDER_IDS,
  );
  assert.deepEqual(
    input.founders.map(({ fullName }) => fullName),
    ["Kenenisa Jaleto", "Abdurahman Kero", "Abdisa"],
  );
  assert.doesNotThrow(() => assertConfiguredFounder(FOUNDER_IDS[0], input));
  assert.throws(
    () => assertConfiguredFounder("44444444-4444-4444-8444-444444444444", input),
    (error) => error instanceof ApiError && error.status === 403,
  );
});

test("founder onboarding rejects missing, malformed, duplicate, or incomplete configuration", () => {
  for (const value of [
    undefined,
    "",
    FOUNDER_IDS.slice(0, 2).join(","),
    [...FOUNDER_IDS.slice(0, 2), FOUNDER_IDS[1]].join(","),
    ["not-a-uuid", ...FOUNDER_IDS.slice(1)].join(","),
  ]) {
    assert.throws(
      () => getConfiguredFounderInput(value),
      (error) => error instanceof ApiError && error.status === 503,
    );
  }
});
