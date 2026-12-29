import { test } from "node:test";
import assert from "node:assert/strict";
import { readFocusPinMessage } from "../mobile/lib/focus-pinning.ts";

const site = "http://192.168.0.20:3220";
const now = 1760000000000;
const message = (type, deadline = now + 1500000) => JSON.stringify({ type, deadline });
const read = (raw, sender = site, doc = site) => readFocusPinMessage(raw, sender, doc, site, now);

test("accepts only the configured site and an active bounded focus timer", () => {
  assert.deepEqual(read(message("stoke.focus.pin"), site + "/#/dashboard", site + "/"), {
    type: "stoke.focus.pin", deadline: now + 1500000,
  });
  assert.equal(read(message("stoke.focus.pin", now)), null);
  assert.equal(read(message("stoke.focus.pin", now + 4 * 60 * 60 * 1000 + 1)), null);
  assert.equal(read(message("stoke.focus.pin"), "https://other.test"), null);
  assert.equal(read(message("stoke.focus.pin"), site, "https://other.test"), null);
  assert.equal(read(message("stoke.focus.pin"), site.replace("3220", "8080")), null);
});

test("allows a matching expired deadline to request cleanup", () => {
  assert.deepEqual(read(message("stoke.focus.unpin", now - 1)), {
    type: "stoke.focus.unpin", deadline: now - 1,
  });
});

test("rejects malformed, oversized and unrelated messages", () => {
  for (const value of ["", "not JSON", " ".repeat(181), "null", "[]", message("open-app"), message("stoke.focus.pin", "123"), message("stoke.focus.pin", now + 0.1)]) {
    assert.equal(read(value), null);
  }
});
