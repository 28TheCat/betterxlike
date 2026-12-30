"use strict";

const message = (key, substitutions) => chrome.i18n.getMessage(key, substitutions);
const uiLanguage = chrome.i18n.getUILanguage().toLowerCase().replace(/-/g, "_");
const locale = uiLanguage.startsWith("zh") ? "zh_CN" : uiLanguage.split("_")[0];
document.documentElement.lang = ["ko", "ja", "zh_CN"].includes(locale) ? (locale === "zh_CN" ? "zh-CN" : locale) : "en";
for (const element of document.querySelectorAll("[data-i18n]")) {
  element.textContent = message(element.dataset.i18n);
}

const toggle = document.querySelector("#enabled");
const pageSettings = document.querySelector("#page-settings");
const selects = [...pageSettings.querySelectorAll("select[data-page]")];
const status = document.querySelector("#status");
const tweetPopupToggle = document.querySelector('#tweet-popup');
const maxColumns = document.querySelector("#max-columns");
const gridGap = document.querySelector("#grid-gap");
let layoutOptions = BxlPages.normalizeLayout();
let tweetPopup = false;
let enabled = false;
let pageModes = BxlPages.normalize();

function render() {
  tweetPopupToggle.checked = tweetPopup;
  tweetPopupToggle.disabled = !enabled;
  toggle.checked = enabled;
  toggle.disabled = false;
  pageSettings.disabled = !enabled;
  for (const select of selects) select.value = pageModes[select.dataset.page];
  maxColumns.value = String(layoutOptions.maxColumns);
  gridGap.value = String(layoutOptions.gap);
  const count = Object.values(pageModes).filter(mode => mode === "grid").length;
  status.textContent = enabled && count
    ? message(count === 1 ? "statusGridOne" : "statusGrid", String(count))
    : message("statusNative");
}

function save(change, rollback) {
  toggle.disabled = true;
  tweetPopupToggle.disabled = true;
  pageSettings.disabled = true;
  chrome.storage.local.set(change, () => {
    const failed = Boolean(chrome.runtime.lastError);
    if (failed) rollback();
    render();
    if (failed) status.textContent = message("statusSaveError");
  });
}

chrome.storage.local.get({ enabled: true, pageModes: BxlPages.defaults, tweetPopup: false, layoutOptions: BxlPages.layoutDefaults }, settings => {
  if (chrome.runtime.lastError) {
    status.textContent = message("statusLoadError");
    return;
  }
  enabled = settings.enabled !== false;
  tweetPopup = settings.tweetPopup === true;
  pageModes = BxlPages.normalize(settings.pageModes);
  layoutOptions = BxlPages.normalizeLayout(settings.layoutOptions);
  render();
});

toggle.addEventListener("change", () => {
  const previous = enabled;
  enabled = toggle.checked;
  save({ enabled }, () => { enabled = previous; });
});

for (const select of selects) select.addEventListener("change", () => {
  const previous = pageModes;
  pageModes = { ...pageModes, [select.dataset.page]: select.value };
  save({ pageModes }, () => { pageModes = previous; });
});

for (const [select, key] of [[maxColumns, "maxColumns"], [gridGap, "gap"]]) {
  select.addEventListener("change", () => {
    const previous = layoutOptions;
    layoutOptions = BxlPages.normalizeLayout({ ...layoutOptions, [key]: Number(select.value) });
    save({ layoutOptions }, () => { layoutOptions = previous; });
  });
}

tweetPopupToggle.addEventListener('change', () => {
  const previous = tweetPopup;
  tweetPopup = tweetPopupToggle.checked;
  save({ tweetPopup }, () => { tweetPopup = previous; });
});
