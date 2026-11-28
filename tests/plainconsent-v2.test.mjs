import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PlainConsent = require("../src/v2/plainconsent.js");

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("PlainConsent v2 exposes version 2.0.0 and all three independent categories", () => {
  assert.equal(PlainConsent.version, "2.0.0");
  assert.deepEqual(PlainConsent.categories, [
    "analytics",
    "advertising",
    "error_monitoring",
  ]);
});

test("Legacy v1 storage record migrates safely without granting advertising or error_monitoring", () => {
  const store = makeMemoryStorage();
  store.setItem(
    "site-consent",
    JSON.stringify({ analytics: true, updated: "2026-11-01T00:00:00.000Z" })
  );
  const parsed = PlainConsent._internals.readConsent("site-consent", store);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.analytics, true);
  assert.equal(parsed.advertising, false);
  assert.equal(parsed.error_monitoring, false);
});

test("Independent categories can be granted or denied without affecting each other", () => {
  const cfg = PlainConsent._internals.resolveConfig({
    categories: { analytics: true, advertising: true, error_monitoring: true },
  });
  const onlyError = PlainConsent._internals.computeEffectiveConsent(
    { analytics: false, advertising: false, error_monitoring: true },
    cfg,
    {}
  );
  assert.equal(onlyError.analytics, false);
  assert.equal(onlyError.advertising, false);
  assert.equal(onlyError.error_monitoring, true);

  const onlyAnalytics = PlainConsent._internals.computeEffectiveConsent(
    { analytics: true, advertising: false, error_monitoring: false },
    cfg,
    {}
  );
  assert.equal(onlyAnalytics.analytics, true);
  assert.equal(onlyAnalytics.advertising, false);
  assert.equal(onlyAnalytics.error_monitoring, false);
});

test("GPC and DNT override analytics and advertising to false while preserving error_monitoring choice", () => {
  const cfg = PlainConsent._internals.resolveConfig({
    categories: { analytics: true, advertising: true, error_monitoring: true },
  });
  const grantedAll = { analytics: true, advertising: true, error_monitoring: true };

  const withGpc = PlainConsent._internals.computeEffectiveConsent(grantedAll, cfg, {
    globalPrivacyControl: true,
  });
  assert.equal(withGpc.privacySignalActive, true);
  assert.equal(withGpc.analytics, false);
  assert.equal(withGpc.advertising, false);
  assert.equal(withGpc.error_monitoring, true);

  const withDnt = PlainConsent._internals.computeEffectiveConsent(grantedAll, cfg, {
    doNotTrack: "1",
  });
  assert.equal(withDnt.privacySignalActive, true);
  assert.equal(withDnt.analytics, false);
  assert.equal(withDnt.advertising, false);
});

test("Google Consent Mode v2 updates analytics_storage and ad_* independently", () => {
  globalThis.dataLayer = [];
  globalThis.gtag = (...args) => globalThis.dataLayer.push(args);

  const cfg = PlainConsent._internals.resolveConfig({
    consentMode: true,
    categories: { analytics: true, advertising: true, error_monitoring: true },
  });

  PlainConsent._internals.applyConsent(
    cfg,
    { analytics: true, advertising: false, error_monitoring: false },
    {}
  );

  const consentUpdate = globalThis.dataLayer.find(
    (entry) => entry[0] === "consent" && entry[1] === "update"
  );
  assert.ok(consentUpdate);
  assert.deepEqual(consentUpdate[2], {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });

  const redaction = globalThis.dataLayer.find(
    (entry) => entry[0] === "set" && entry[1] === "ads_data_redaction"
  );
  assert.equal(redaction[2], true);
});

test("onChange subscribers receive updates when consent is applied", () => {
  const received = [];
  const off = PlainConsent.onChange((detail) => received.push(detail));
  const cfg = PlainConsent._internals.resolveConfig({ consentMode: false });
  PlainConsent._internals.applyConsent(
    cfg,
    { analytics: false, advertising: true, error_monitoring: false },
    {}
  );
  off();
  assert.equal(received.length, 1);
  assert.equal(received[0].analytics, false);
  assert.equal(received[0].advertising, true);
  assert.equal(received[0].error_monitoring, false);
});
