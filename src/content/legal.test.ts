import assert from "node:assert/strict";
import { test } from "node:test";
import { LEGAL_DOCUMENTS, LEGAL_PLACEHOLDERS, LEGAL_REVIEW_BANNER } from "./legal.ts";

const combined = LEGAL_DOCUMENTS.map((doc) =>
  [doc.title, ...doc.sections.flatMap((section) => [section.heading, ...section.paragraphs])].join("\n")
).join("\n");

test("privacy and terms are marked as a template and use placeholders only", () => {
  assert.match(combined, new RegExp(LEGAL_REVIEW_BANNER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(combined, /Privacy Policy/);
  assert.match(combined, /Terms of Use/);
  for (const placeholder of Object.values(LEGAL_PLACEHOLDERS)) {
    assert.equal(combined.includes(placeholder), true);
  }
  assert.doesNotMatch(combined, /@/);
  assert.doesNotMatch(combined, /\+44|\b0\d{10}\b/);
});

test("the template covers reports, analytics, hosting, attribution, and signs", () => {
  assert.match(combined, /driver report/i);
  assert.match(combined, /two hours/i);
  assert.match(combined, /cookieless/i);
  assert.match(combined, /page views/i);
  assert.match(combined, /no third-party/i);
  assert.match(combined, /Firestore/);
  assert.match(combined, /Cloud Run/);
  assert.match(combined, /OpenStreetMap/);
  assert.match(combined, /Open Database Licence/);
  assert.match(combined, /Open Government Licence/);
  assert.match(combined, /Camden/);
  assert.match(combined, /Westminster/);
  assert.match(combined, /check the signs/i);
  assert.match(combined, /UK GDPR/);
});
