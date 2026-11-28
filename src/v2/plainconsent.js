(function (global) {
  "use strict";

  var VERSION = "2.0.0";
  var DEFAULT_COFFEE_URL = "https://ko-fi.com/bertaone";
  var DEFAULT_PROJECT_URL = "https://plainconsent.berta.one";
  var DEFAULT_STORAGE_KEY = "plainconsent";
  var SETTINGS_SELECTOR = "[data-plainconsent-settings],[data-cookie-settings]";
  var EVENT_NAME = "plainconsent:change";
  var CATEGORIES = ["analytics", "advertising", "error_monitoring"];

  var ANALYTICS_COOKIE_PREFIXES = ["_ga", "_gid", "_gat", "_ph_", "ph_"];
  var ADVERTISING_COOKIE_PREFIXES = ["_gcl_", "_fbp", "_fbc", "_uet", "_oai"];

  var defaults = {
    privacyUrl: "/privacy.html",
    storageKey: DEFAULT_STORAGE_KEY,
    googleAnalyticsId: "",
    googleAnalyticsIds: [],
    googleAnalyticsOptions: {},
    googleAdsId: "",
    googleAdsIds: [],
    googleAdsOptions: {},
    projectUrl: DEFAULT_PROJECT_URL,
    consentMode: true,
    respectPrivacySignals: true,
    categories: {
      analytics: true,
      advertising: false,
      error_monitoring: true,
    },
    cleanupStorageKeys: {
      analytics: [],
      advertising: [],
      error_monitoring: [],
    },
    texts: {
      title: "Privacy and cookie preferences",
      description:
        "We use strictly necessary cookies so this site works. Analytics, advertising and error monitoring remain off unless you opt in. See our {privacy} for details.",
      privacyLabel: "Privacy Policy",
      acceptAll: "Accept all",
      rejectAll: "Reject all",
      manage: "Manage preferences",
      save: "Save preferences",
      privacySignalNotice:
        "Your browser is sending a Global Privacy Control or Do Not Track signal. Analytics and advertising remain disabled.",
      categoryLabels: {
        analytics: "Analytics",
        advertising: "Advertising",
        error_monitoring: "Error monitoring",
      },
      categoryDescriptions: {
        analytics: "Helps us understand page visits and feature usage without cross-site profiling.",
        advertising: "Measures referrals from paid campaigns and advertising platforms.",
        error_monitoring: "Captures technical crash diagnostics to fix bugs; personal data is scrubbed.",
      },
      credit:
        "Powered by {nameLink} — free forever for small sites · built for indie sites, not enterprise — {coffee}",
      creditName: "PlainConsent",
      creditCoffee: "support us on Ko-fi",
    },
    credit: {
      show: true,
      coffeeUrl: DEFAULT_COFFEE_URL,
    },
    scripts: [],
  };

  var listeners = [];
  var activeConfig = null;
  var activeBanner = null;
  var loadedTagIds = Object.create(null);

  function merge(target, source) {
    if (!source) return target;
    var out = Object.assign({}, target);
    Object.keys(source).forEach(function (key) {
      if (
        source[key] &&
        typeof source[key] === "object" &&
        !Array.isArray(source[key])
      ) {
        out[key] = merge(target[key] || {}, source[key]);
      } else if (source[key] !== undefined) {
        out[key] = source[key];
      }
    });
    return out;
  }

  function readDataConfig(scriptEl) {
    if (!scriptEl || !scriptEl.dataset) return {};
    var data = scriptEl.dataset;
    var cfg = {};
    if (data.privacyUrl) cfg.privacyUrl = data.privacyUrl;
    if (data.storageKey) cfg.storageKey = data.storageKey;
    if (data.gaId || data.googleAnalyticsId) {
      cfg.googleAnalyticsId = data.gaId || data.googleAnalyticsId;
    }
    if (data.adsId || data.googleAdsId) {
      cfg.googleAdsId = data.adsId || data.googleAdsId;
      cfg.categories = merge(cfg.categories || {}, { advertising: true });
    }
    if (data.noStyles === "true") cfg.noStyles = true;
    if (data.noCredit === "true") cfg.credit = { show: false };
    if (data.coffeeUrl) {
      cfg.credit = merge(defaults.credit, { coffeeUrl: data.coffeeUrl });
    }
    return cfg;
  }

  function resolveConfig(override) {
    var scriptEl =
      typeof document !== "undefined"
        ? document.currentScript ||
          document.querySelector('script[src*="plainconsent"]')
        : null;
    var merged = merge(
      defaults,
      merge(readDataConfig(scriptEl), override || global.plainConsentConfig || {})
    );
    if (getAdsIds(merged).length > 0 && merged.categories.advertising !== true) {
      merged.categories = merge(merged.categories, { advertising: true });
    }
    return merged;
  }

  function privacySignalActive(nav) {
    try {
      var n = nav || (typeof navigator !== "undefined" ? navigator : null);
      if (!n) return false;
      if (n.globalPrivacyControl === true) return true;
      return n.doNotTrack === "1" || n.doNotTrack === "yes";
    } catch (_err) {
      return false;
    }
  }

  function normaliseConsentRecord(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (
      typeof raw.analytics !== "boolean" &&
      typeof raw.advertising !== "boolean" &&
      typeof raw.error_monitoring !== "boolean"
    ) {
      return null;
    }
    return {
      version: 2,
      analytics: raw.analytics === true,
      advertising: raw.advertising === true,
      error_monitoring: raw.error_monitoring === true,
      updated: typeof raw.updated === "string" ? raw.updated : new Date().toISOString(),
    };
  }

  function readConsent(storageKey, storage) {
    try {
      var store = storage || global.localStorage;
      if (!store) return null;
      var raw = store.getItem(storageKey);
      if (!raw) return null;
      return normaliseConsentRecord(JSON.parse(raw));
    } catch (_err) {
      return null;
    }
  }

  function saveConsent(storageKey, prefs, storage) {
    var record = {
      version: 2,
      analytics: Boolean(prefs && prefs.analytics),
      advertising: Boolean(prefs && prefs.advertising),
      error_monitoring: Boolean(prefs && prefs.error_monitoring),
      updated: new Date().toISOString(),
    };
    try {
      var store = storage || global.localStorage;
      if (store) store.setItem(storageKey, JSON.stringify(record));
    } catch (_err) {
      /* storage blocked */
    }
    return record;
  }

  function computeEffectiveConsent(record, config, nav) {
    var base = record || {
      version: 2,
      analytics: false,
      advertising: false,
      error_monitoring: false,
      updated: null,
    };
    var gpc = config && config.respectPrivacySignals !== false && privacySignalActive(nav);
    return {
      version: 2,
      decided: Boolean(record),
      privacySignalActive: gpc,
      analytics: gpc ? false : Boolean(base.analytics),
      advertising: gpc ? false : Boolean(base.advertising),
      error_monitoring: Boolean(base.error_monitoring),
      updated: base.updated || null,
    };
  }

  function ensureDataLayer() {
    global.dataLayer = global.dataLayer || [];
    if (!global.gtag) {
      global.gtag = function gtag() {
        global.dataLayer.push(arguments);
      };
    }
    return global.gtag;
  }

  function setConsentModeDefault(gtag) {
    gtag("consent", "default", {
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: "denied",
      functionality_storage: "denied",
      personalization_storage: "denied",
      security_storage: "granted",
      wait_for_update: 500,
    });
    gtag("set", "ads_data_redaction", true);
  }

  function updateConsentMode(gtag, effective) {
    var analyticsState = effective.analytics ? "granted" : "denied";
    var adState = effective.advertising ? "granted" : "denied";
    gtag("consent", "update", {
      analytics_storage: analyticsState,
      ad_storage: adState,
      ad_user_data: adState,
      ad_personalization: adState,
    });
    gtag("set", "ads_data_redaction", !effective.advertising);
  }

  function getAnalyticsIds(config) {
    if (config.googleAnalyticsIds && config.googleAnalyticsIds.length) {
      return config.googleAnalyticsIds.filter(Boolean);
    }
    return config.googleAnalyticsId ? [config.googleAnalyticsId] : [];
  }

  function getAdsIds(config) {
    if (config.googleAdsIds && config.googleAdsIds.length) {
      return config.googleAdsIds.filter(Boolean);
    }
    return config.googleAdsId ? [config.googleAdsId] : [];
  }

  function loadGtagIds(ids, optionsMap) {
    if (!ids.length || typeof document === "undefined") return;
    var pending = ids.filter(function (id) {
      return id && !loadedTagIds[id];
    });
    if (!pending.length) return;
    var gtag = ensureDataLayer();
    if (!global.__plainConsentGtagJsBooted) {
      global.__plainConsentGtagJsBooted = true;
      gtag("js", new Date());
    }
    pending.forEach(function (id) {
      loadedTagIds[id] = true;
      var opts = {};
      if (optionsMap) {
        opts =
          optionsMap[id] ||
          (typeof optionsMap === "object" ? optionsMap : {});
      }
      gtag("config", id, opts);
      var script = document.createElement("script");
      script.async = true;
      script.src =
        "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
      document.head.appendChild(script);
    });
  }

  function loadScriptEntry(entry) {
    if (!entry || entry.__loaded || typeof document === "undefined") return;
    entry.__loaded = true;
    if (entry.type === "inline" && entry.code) {
      var inline = document.createElement("script");
      inline.text = entry.code;
      document.head.appendChild(inline);
      return;
    }
    if (!entry.src) return;
    var script = document.createElement("script");
    script.async = entry.async !== false;
    script.src = entry.src;
    document.head.appendChild(script);
  }

  function expireCookiesByPrefixes(prefixes) {
    if (typeof document === "undefined" || !document.cookie) return;
    var host = (global.location && global.location.hostname) || "";
    var domainCandidates = [""];
    if (host && host.indexOf(".") !== -1) {
      domainCandidates.push("." + host);
      var parts = host.split(".");
      if (parts.length > 2) {
        domainCandidates.push("." + parts.slice(-2).join("."));
      }
    }
    document.cookie.split(";").forEach(function (part) {
      var name = part.split("=")[0].trim();
      if (!name) return;
      var matched = prefixes.some(function (prefix) {
        return name === prefix || name.indexOf(prefix) === 0;
      });
      if (!matched) return;
      domainCandidates.forEach(function (domain) {
        var domAttr = domain ? "; Domain=" + domain : "";
        document.cookie =
          name + "=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT" + domAttr;
      });
    });
  }

  function removeStorageKeys(keys) {
    if (!keys || !keys.length) return;
    try {
      var store = global.localStorage;
      if (!store) return;
      keys.forEach(function (k) {
        if (k) store.removeItem(k);
      });
    } catch (_err) {
      /* storage blocked */
    }
  }

  function cleanupRevoked(config, effective) {
    var cleanup = (config && config.cleanupStorageKeys) || {};
    if (!effective.analytics) {
      expireCookiesByPrefixes(ANALYTICS_COOKIE_PREFIXES);
      removeStorageKeys(cleanup.analytics);
      getAnalyticsIds(config).forEach(function (id) {
        global["ga-disable-" + id] = true;
      });
    } else {
      getAnalyticsIds(config).forEach(function (id) {
        global["ga-disable-" + id] = false;
      });
    }
    if (!effective.advertising) {
      expireCookiesByPrefixes(ADVERTISING_COOKIE_PREFIXES);
      removeStorageKeys(cleanup.advertising);
      if (typeof global.oaiq === "function") {
        try {
          global.oaiq("consent", false);
        } catch (_err) {
          /* ignore */
        }
      }
    }
    if (!effective.error_monitoring) {
      removeStorageKeys(cleanup.error_monitoring);
    }
  }

  function emitChange(effective) {
    listeners.slice().forEach(function (fn) {
      try {
        fn(effective);
      } catch (_err) {
        /* isolate subscriber errors */
      }
    });
    if (typeof global.dispatchEvent === "function" && typeof CustomEvent === "function") {
      try {
        global.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: effective }));
      } catch (_err) {
        /* ignore */
      }
    }
  }

  function applyConsent(config, record, nav) {
    var effective = computeEffectiveConsent(record, config, nav);
    if (config.consentMode) {
      updateConsentMode(ensureDataLayer(), effective);
    }
    if (effective.analytics && getAnalyticsIds(config).length) {
      loadGtagIds(getAnalyticsIds(config), config.googleAnalyticsOptions);
    }
    if (effective.advertising && getAdsIds(config).length) {
      loadGtagIds(getAdsIds(config), config.googleAdsOptions);
    }
    (config.scripts || []).forEach(function (entry) {
      if (entry && entry.category && effective[entry.category] === true) {
        loadScriptEntry(entry);
      }
    });
    cleanupRevoked(config, effective);
    emitChange(effective);
    return effective;
  }

  function injectStylesheet() {
    if (typeof document === "undefined") return;
    if (document.querySelector('link[data-plainconsent-styles="true"]')) return;
    var scriptEl =
      document.currentScript ||
      document.querySelector('script[src*="plainconsent"]');
    var href = "plainconsent.css";
    if (scriptEl && scriptEl.src) {
      href = scriptEl.src.replace(
        /plainconsent(\.min)?\.js(\?.*)?$/i,
        "plainconsent$1.css"
      );
    }
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.setAttribute("data-plainconsent-styles", "true");
    document.head.appendChild(link);
  }

  function fillTemplate(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, function (_match, key) {
      return vars[key] != null ? vars[key] : "";
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildDescription(config) {
    var privacyLink =
      '<a href="' +
      escapeHtml(config.privacyUrl) +
      '">' +
      escapeHtml(config.texts.privacyLabel) +
      "</a>";
    return fillTemplate(config.texts.description, { privacy: privacyLink });
  }

  function buildCredit(config) {
    if (!config.credit || config.credit.show === false) return "";
    var coffeeUrl = config.credit.coffeeUrl || DEFAULT_COFFEE_URL;
    var projectUrl = config.projectUrl || DEFAULT_PROJECT_URL;
    var coffeeLink =
      '<a href="' +
      escapeHtml(coffeeUrl) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(config.texts.creditCoffee) +
      "</a>";
    var nameLink =
      '<a href="' +
      escapeHtml(projectUrl) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(config.texts.creditName) +
      "</a>";
    var creditText = fillTemplate(config.texts.credit, {
      name: escapeHtml(config.texts.creditName),
      nameLink: nameLink,
      coffee: coffeeLink,
    });
    return '<p class="plainconsent-credit">' + creditText + "</p>";
  }

  function enabledCategories(config) {
    return CATEGORIES.filter(function (cat) {
      return config.categories && config.categories[cat] === true;
    });
  }

  function buildPreferencesHtml(config, gpcActive) {
    var cats = enabledCategories(config);
    var rows = cats
      .map(function (cat) {
        var blockedByGpc = gpcActive && (cat === "analytics" || cat === "advertising");
        var label = (config.texts.categoryLabels && config.texts.categoryLabels[cat]) || cat;
        var desc =
          (config.texts.categoryDescriptions && config.texts.categoryDescriptions[cat]) || "";
        return (
          '<label class="plainconsent-toggle">' +
          '<input type="checkbox" data-plainconsent-cat="' +
          cat +
          '"' +
          (blockedByGpc ? " disabled" : "") +
          " />" +
          '<span class="plainconsent-toggle-copy">' +
          "<strong>" +
          escapeHtml(label) +
          "</strong>" +
          (desc ? "<small>" + escapeHtml(desc) + "</small>" : "") +
          "</span>" +
          "</label>"
        );
      })
      .join("");
    var notice = gpcActive
      ? '<p class="plainconsent-gpc">' +
        escapeHtml(config.texts.privacySignalNotice) +
        "</p>"
      : "";
    return (
      '<div class="plainconsent-prefs" data-plainconsent-prefs hidden>' +
      notice +
      '<div class="plainconsent-toggles">' +
      rows +
      "</div>" +
      '<div class="plainconsent-actions">' +
      '<button type="button" class="plainconsent-btn" data-plainconsent="save">' +
      escapeHtml(config.texts.save) +
      "</button>" +
      "</div>" +
      "</div>"
    );
  }

  function syncCheckboxes(banner, effective) {
    if (!banner) return;
    CATEGORIES.forEach(function (cat) {
      var input = banner.querySelector('input[data-plainconsent-cat="' + cat + '"]');
      if (input) input.checked = Boolean(effective && effective[cat]);
    });
  }

  function hideBanner(banner) {
    banner.classList.remove("is-visible");
    banner.setAttribute("aria-hidden", "true");
  }

  function showBanner(banner, expandPrefs) {
    if (activeConfig) {
      var stored = readConsent(activeConfig.storageKey);
      syncCheckboxes(banner, computeEffectiveConsent(stored, activeConfig));
    }
    var prefsPanel = banner.querySelector("[data-plainconsent-prefs]");
    if (prefsPanel) prefsPanel.hidden = !expandPrefs;
    banner.classList.add("is-visible");
    banner.setAttribute("aria-hidden", "false");
  }

  function createBanner(config, onSave) {
    var gpc = config.respectPrivacySignals !== false && privacySignalActive();
    var banner = document.createElement("div");
    banner.id = "plainconsent-banner";
    banner.className = "plainconsent";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-labelledby", "plainconsent-title");
    banner.setAttribute("aria-hidden", "true");
    banner.innerHTML =
      '<div class="plainconsent-inner">' +
      '<p id="plainconsent-title" class="plainconsent-title">' +
      escapeHtml(config.texts.title) +
      "</p>" +
      '<p class="plainconsent-desc">' +
      buildDescription(config) +
      "</p>" +
      '<div class="plainconsent-actions">' +
      '<button type="button" class="plainconsent-btn plainconsent-btn-primary" data-plainconsent="accept">' +
      escapeHtml(config.texts.acceptAll) +
      "</button>" +
      '<button type="button" class="plainconsent-btn" data-plainconsent="reject">' +
      escapeHtml(config.texts.rejectAll) +
      "</button>" +
      '<button type="button" class="plainconsent-btn" data-plainconsent="manage">' +
      escapeHtml(config.texts.manage) +
      "</button>" +
      "</div>" +
      buildPreferencesHtml(config, gpc) +
      buildCredit(config) +
      "</div>";

    banner.addEventListener("click", function (event) {
      var button = event.target && event.target.closest
        ? event.target.closest("[data-plainconsent]")
        : null;
      if (!button) return;
      var action = button.getAttribute("data-plainconsent");
      if (action === "manage") {
        var panel = banner.querySelector("[data-plainconsent-prefs]");
        if (panel) panel.hidden = !panel.hidden;
        return;
      }
      if (action === "accept") {
        var cats = enabledCategories(config);
        onSave({
          analytics: cats.indexOf("analytics") !== -1,
          advertising: cats.indexOf("advertising") !== -1,
          error_monitoring: cats.indexOf("error_monitoring") !== -1,
        });
        hideBanner(banner);
        return;
      }
      if (action === "reject") {
        onSave({ analytics: false, advertising: false, error_monitoring: false });
        hideBanner(banner);
        return;
      }
      if (action === "save") {
        var prefs = { analytics: false, advertising: false, error_monitoring: false };
        CATEGORIES.forEach(function (cat) {
          var input = banner.querySelector('input[data-plainconsent-cat="' + cat + '"]');
          if (input && !input.disabled) prefs[cat] = Boolean(input.checked);
        });
        onSave(prefs);
        hideBanner(banner);
      }
    });

    document.body.appendChild(banner);
    return banner;
  }

  function bindSettingsLink(banner) {
    document.addEventListener("click", function (event) {
      var link = event.target && event.target.closest
        ? event.target.closest(SETTINGS_SELECTOR)
        : null;
      if (!link) return;
      event.preventDefault();
      showBanner(banner, true);
    });
  }

  function init() {
    try {
      if (typeof document === "undefined") return;
      if (document.getElementById("plainconsent-banner")) return;

      if (!document.body) {
        if (document.readyState === "loading") {
          document.addEventListener("DOMContentLoaded", init, { once: true });
        }
        return;
      }

      if (global.__plainConsentInitialized) return;
      global.__plainConsentInitialized = true;

      var config = resolveConfig();
      activeConfig = config;

      if (config.consentMode) setConsentModeDefault(ensureDataLayer());
      if (!config.noStyles) injectStylesheet();

      var banner = createBanner(config, function (prefs) {
        var record = saveConsent(config.storageKey, prefs);
        applyConsent(config, record);
      });
      activeBanner = banner;
      bindSettingsLink(banner);

      var consent = readConsent(config.storageKey);
      if (consent) {
        applyConsent(config, consent);
        return;
      }

      applyConsent(config, null);
      showBanner(banner, false);
    } catch (err) {
      if (typeof console !== "undefined" && console.error) {
        console.error("[PlainConsent] init failed:", err);
      }
    }
  }

  var api = {
    version: VERSION,
    eventName: EVENT_NAME,
    categories: CATEGORIES.slice(),
    open: function open() {
      var banner = activeBanner || (typeof document !== "undefined" && document.getElementById("plainconsent-banner"));
      if (banner) showBanner(banner, false);
    },
    openPreferences: function openPreferences() {
      var banner = activeBanner || (typeof document !== "undefined" && document.getElementById("plainconsent-banner"));
      if (banner) showBanner(banner, true);
    },
    getConsent: function getConsent() {
      var config = activeConfig || resolveConfig();
      return readConsent(config.storageKey);
    },
    getEffectiveConsent: function getEffectiveConsent() {
      var config = activeConfig || resolveConfig();
      return computeEffectiveConsent(readConsent(config.storageKey), config);
    },
    hasConsent: function hasConsent(category) {
      if (CATEGORIES.indexOf(category) === -1) return false;
      var effective = api.getEffectiveConsent();
      return effective[category] === true;
    },
    setConsent: function setConsent(partial) {
      var config = activeConfig || resolveConfig();
      var current = readConsent(config.storageKey) || {
        analytics: false,
        advertising: false,
        error_monitoring: false,
      };
      var next = {
        analytics:
          partial && typeof partial.analytics === "boolean"
            ? partial.analytics
            : current.analytics,
        advertising:
          partial && typeof partial.advertising === "boolean"
            ? partial.advertising
            : current.advertising,
        error_monitoring:
          partial && typeof partial.error_monitoring === "boolean"
            ? partial.error_monitoring
            : current.error_monitoring,
      };
      var record = saveConsent(config.storageKey, next);
      return applyConsent(config, record);
    },
    onChange: function onChange(callback) {
      if (typeof callback !== "function") return function () {};
      listeners.push(callback);
      return function unsubscribe() {
        var idx = listeners.indexOf(callback);
        if (idx !== -1) listeners.splice(idx, 1);
      };
    },
    _internals: {
      normaliseConsentRecord: normaliseConsentRecord,
      computeEffectiveConsent: computeEffectiveConsent,
      privacySignalActive: privacySignalActive,
      resolveConfig: resolveConfig,
      readConsent: readConsent,
      saveConsent: saveConsent,
      applyConsent: applyConsent,
    },
  };

  global.PlainConsent = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
