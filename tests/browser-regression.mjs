import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// Resolve Playwright from existing E: installation to avoid C: downloads.
const { chromium } = require("E:/D_Backup/italian-learning-app/node_modules/playwright");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const distJs = fs.readFileSync(path.join(root, "dist", "v2", "plainconsent.js"), "utf8");
const distCss = fs.readFileSync(path.join(root, "dist", "v2", "plainconsent.css"), "utf8");

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/dist/plainconsent.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(distJs);
        return;
      }
      if (url.pathname === "/dist/plainconsent.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(distCss);
        return;
      }
      if (url.pathname === "/v1-compat.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html><head>
  <link rel="stylesheet" href="/dist/plainconsent.css" />
  <script>
    window.__pcEvents = [];
    window.addEventListener("plainconsent:change", function (e) { window.__pcEvents.push(e.detail); });
    window.plainConsentConfig = {
      privacyUrl: "/privacy.html",
      storageKey: "legacy-site-consent",
      googleAnalyticsId: "G-TESTLEGACY1",
      googleAdsId: "AW-17963192467",
      categories: { analytics: true, advertising: true, error_monitoring: true }
    };
  </script>
  <script src="/dist/plainconsent.js" defer></script>
</head><body><a href="#" data-plainconsent-settings>Cookie settings</a></body></html>`);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html><head>
  <link rel="stylesheet" href="/dist/plainconsent.css" />
  <script>
    window.__pcEvents = [];
    window.addEventListener("plainconsent:change", function (e) { window.__pcEvents.push(e.detail); });
    window.plainConsentConfig = {
      privacyUrl: "/privacy.html",
      storageKey: "pc-v2-test-consent",
      googleAnalyticsId: "G-TESTV20001",
      googleAdsId: "AW-17963192467",
      cleanupStorageKeys: { advertising: ["ad_click_attr"], analytics: ["ph_extra"] },
      categories: { analytics: true, advertising: true, error_monitoring: true }
    };
  </script>
  <script src="/dist/plainconsent.js" defer></script>
</head><body><main><a href="#" data-plainconsent-settings>Cookie settings</a></main></body></html>`);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function run() {
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const results = [];

  async function runCase(name, fn) {
    const context = await browser.newContext();
    const blockedNetwork = [];
    await context.route("https://www.googletagmanager.com/**", (route) => {
      blockedNetwork.push(route.request().url());
      route.fulfill({ status: 200, contentType: "application/javascript", body: "/* stubbed gtag */" });
    });
    const page = await context.newPage();
    try {
      await fn(page, blockedNetwork);
      results.push({ name, pass: true });
      console.log(`PASS: ${name}`);
    } finally {
      await context.close();
    }
  }

  try {
    await runCase("1. Default-deny before choice: banner visible, zero gtag requests, Consent Mode denied", async (page, net) => {
      await page.goto(`${baseUrl}/`);
      await page.waitForSelector("#plainconsent-banner.is-visible");
      assert.equal(net.length, 0, "Expected zero gtag network calls before consent");
      const eff = await page.evaluate(() => window.PlainConsent.getEffectiveConsent());
      assert.equal(eff.decided, false);
      assert.equal(eff.analytics, false);
      assert.equal(eff.advertising, false);
      assert.equal(eff.error_monitoring, false);
      const defaults = await page.evaluate(() =>
        window.dataLayer.map((a) => Array.from(a)).find((a) => a[0] === "consent" && a[1] === "default")
      );
      assert.equal(defaults[2].analytics_storage, "denied");
      assert.equal(defaults[2].ad_storage, "denied");
      assert.equal(defaults[2].ad_user_data, "denied");
      assert.equal(defaults[2].ad_personalization, "denied");
    });

    await runCase("2. v1 backward compatibility: legacy {analytics:true} NEVER grants advertising or error_monitoring", async (page, net) => {
      await page.addInitScript(() => {
        localStorage.setItem(
          "legacy-site-consent",
          JSON.stringify({ analytics: true, updated: "2026-10-01T00:00:00.000Z" })
        );
      });
      await page.goto(`${baseUrl}/v1-compat.html`);
      await page.waitForFunction(() => Boolean(window.PlainConsent));
      const eff = await page.evaluate(() => window.PlainConsent.getEffectiveConsent());
      assert.equal(eff.analytics, true);
      assert.equal(eff.advertising, false, "Legacy analytics:true MUST NOT grant advertising");
      assert.equal(eff.error_monitoring, false, "Legacy analytics:true MUST NOT grant error_monitoring");
      assert.equal(net.some((u) => u.includes("G-TESTLEGACY1")), true, "GA4 should load for legacy analytics:true");
      assert.equal(net.some((u) => u.includes("AW-17963192467")), false, "Google Ads MUST NOT load for legacy analytics:true");
    });

    await runCase("3. Independent preferences: error_monitoring only loads ZERO GA4 and ZERO Google Ads", async (page, net) => {
      await page.goto(`${baseUrl}/`);
      await page.waitForSelector("#plainconsent-banner.is-visible");
      await page.click('[data-plainconsent="manage"]');
      await page.check('input[data-plainconsent-cat="error_monitoring"]');
      await page.click('[data-plainconsent="save"]');
      assert.equal(net.length, 0, "error_monitoring alone must not load GA4 or Google Ads");
      const eff = await page.evaluate(() => window.PlainConsent.getEffectiveConsent());
      assert.equal(eff.analytics, false);
      assert.equal(eff.advertising, false);
      assert.equal(eff.error_monitoring, true);
    });

    await runCase("4. Independent preferences: analytics only loads GA4, blocks Google Ads; withdrawal clears cookies & storage", async (page, net) => {
      await page.goto(`${baseUrl}/`);
      await page.waitForSelector("#plainconsent-banner.is-visible");
      await page.evaluate(() => {
        document.cookie = "_ga=GA1.1.123456.789012; Path=/";
        document.cookie = "_gcl_au=1.1.999999; Path=/";
        localStorage.setItem("ad_click_attr", "gclid_test");
        localStorage.setItem("ph_extra", "1");
      });
      await page.click('[data-plainconsent="manage"]');
      await page.check('input[data-plainconsent-cat="analytics"]');
      await page.click('[data-plainconsent="save"]');
      assert.equal(net.some((u) => u.includes("G-TESTV20001")), true);
      assert.equal(net.some((u) => u.includes("AW-17963192467")), false);
      // Advertising was denied so _gcl_au and ad_click_attr should already be cleared
      const midState = await page.evaluate(() => ({
        cookies: document.cookie,
        adAttr: localStorage.getItem("ad_click_attr"),
      }));
      assert.equal(midState.cookies.includes("_gcl_au"), false);
      assert.equal(midState.adAttr, null);

      // Re-open via Cookie settings link and reject all
      await page.click("[data-plainconsent-settings]");
      await page.waitForSelector("#plainconsent-banner.is-visible");
      await page.click('[data-plainconsent="reject"]');
      const afterReject = await page.evaluate(() => ({
        cookies: document.cookie,
        phExtra: localStorage.getItem("ph_extra"),
        gaDisabled: window["ga-disable-G-TESTV20001"],
        eff: window.PlainConsent.getEffectiveConsent(),
      }));
      assert.equal(afterReject.cookies.includes("_ga="), false, "_ga cookie must be expired on withdrawal");
      assert.equal(afterReject.phExtra, null, "analytics cleanupStorageKeys must be removed");
      assert.equal(afterReject.gaDisabled, true, "ga-disable flag must be true after withdrawal");
      assert.equal(afterReject.eff.analytics, false);
    });

    await runCase("5. GPC browser signal blocks analytics & advertising even on Accept All, preserves error_monitoring", async (page, net) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
      });
      await page.goto(`${baseUrl}/`);
      await page.waitForSelector("#plainconsent-banner.is-visible");
      await page.click('[data-plainconsent="accept"]');
      assert.equal(net.length, 0, "GPC must block GA4 and Google Ads network loads");
      const eff = await page.evaluate(() => window.PlainConsent.getEffectiveConsent());
      assert.equal(eff.privacySignalActive, true);
      assert.equal(eff.analytics, false);
      assert.equal(eff.advertising, false);
      assert.equal(eff.error_monitoring, true);
    });

    console.log(`\nALL ${results.length}/${results.length} PLAINCONSENT V2 BROWSER REGRESSION TESTS PASSED`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
