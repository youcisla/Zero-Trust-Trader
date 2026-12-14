import { test } from "node:test";
import assert from "node:assert/strict";
import { NextResponse } from "next/server.js";
import {
  assembleSessionCookie,
  sessionCookieNamesPresent,
  splitSessionCookie,
} from "../src/lib/session-cookie.ts";

test("large session value chunks under browser cookie limit", () => {
  const value = "a".repeat(9000) + "-_=";
  const chunks = splitSessionCookie(value);
  assert.ok(chunks.length >= 3);
  const res = NextResponse.redirect("https://example.test/check");
  for (const c of chunks)
    res.cookies.set(c.name, c.value, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 3600,
    });
  for (const h of res.headers.getSetCookie()) {
    assert.ok(Buffer.byteLength(h, "utf8") < 4096, h.slice(0, 40));
    assert.match(h, /Path=\//);
    assert.match(h, /Secure/);
    assert.match(h, /HttpOnly/);
    assert.match(h, /SameSite=lax/i);
    assert.doesNotMatch(h, /SameSite=None/i);
  }
  assert.equal(assembleSessionCookie(chunks), value);
});

test("legacy single cookie passes through; gap fails closed", () => {
  assert.equal(assembleSessionCookie([{ name: "ztt_etoro", value: "abc" }]), "abc");
  assert.equal(
    assembleSessionCookie([
      { name: "ztt_etoro", value: "a" },
      { name: "ztt_etoro_2", value: "c" },
    ]),
    null,
  );
  assert.deepEqual(
    sessionCookieNamesPresent([
      { name: "ztt_etoro", value: "a" },
      { name: "ztt_etoro_1", value: "b" },
      { name: "other", value: "x" },
    ]),
    ["ztt_etoro", "ztt_etoro_1"],
  );
});
