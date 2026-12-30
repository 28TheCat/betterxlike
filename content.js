(() => {
  "use strict";

  const FLAG = "data-bxl-active";
  const OWNED = ["data-bxl-main", "data-bxl-shell", "data-bxl-wrapper",
    "data-bxl-primary", "data-bxl-grid", "data-bxl-cell", "data-bxl-sidebar",
    "data-bxl-feed", "data-bxl-nav", "data-bxl-layout", "data-bxl-card", "data-bxl-index",
    "data-bxl-profile-header", "data-bxl-profile-cover", "data-bxl-profile-avatar",
    "data-bxl-profile-overlap", "data-bxl-thread", "data-bxl-thread-hover"];
  const SIDEBAR_CONTENT = '[data-testid="SearchBox_Search_Input"], [data-testid="trend"], [data-testid="UserCell"]';
  const FOLLOW_CONTENT = '[data-testid="UserCell"], [data-testid="whoToFollow"], a[href*="/i/connect_people"]';
  const LOADING = '[role="progressbar"], [aria-busy="true"]';
  const FOLLOW_TITLES = new Set(["팔로우 추천", "Who to follow", "You might like", "おすすめユーザー", "推荐关注", "你可能喜欢"]);
  const ownedElements = new Set();
  // Wait for the saved setting before painting, so disabled users see no flash.
  let enabled = false;
  let pageModes = BxlPages.normalize();
  let frame = 0;
  let routeTimer = 0;
  let emptySince = null;
  const routeKey = () => location.pathname + location.search;
  let lastPath = routeKey();
  let collectionPath = routeKey();
  const layout = new BxlVirtualGrid(mark, schedule, new BxlVirtualGrid.MasonryStrategy());
  const videos = new BxlVideoPolicy(() => useGrid() && document.documentElement.getAttribute("data-bxl-path") === routeKey());

  // X navigates between pages without reloading the content script.
  function useGrid() {
    const page = BxlPages.pageType(location.pathname);
    return enabled && page && pageModes[page] === "grid";
  }

  function mark(element, name, value = "") {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    ownedElements.add(element);
  }

  const actionRows = new Map();
  const profileCache = new WeakMap();
  const actionResize = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const state = actionRows.get(target);
      if (state && state.width !== contentRect.width) {
        state.width = contentRect.width;
        state.dirty = true;
        schedule();
      }
    }
  }) : null;

  const shortCount = new Intl.NumberFormat("en", {
    notation: "compact", maximumFractionDigits: 1, compactDisplay: "short"
  });

  function parseCount(raw) {
    const value = raw.trim().replace(/[\u00a0\u202f\s]/g, "");
    if (/^\d+$/.test(value)) return Number(value);
    const grouped = value.match(/^(\d{1,3})(,\d{3})+$/);
    if (grouped) return Number(value.replace(/,/g, ""));
    return null;
  }

  function resetActions(row) {
    row.removeAttribute("data-bxl-actions");
    for (const label of row.querySelectorAll("[data-bxl-short-count]")) {
      label.removeAttribute("data-bxl-short-count");
    }
  }

  function compactActions(row) {
    if (row.getAttribute("data-bxl-actions") !== "compact") {
      row.setAttribute("data-bxl-actions", "compact");
    }
    const keep = new Set();
    for (const label of row.querySelectorAll('button span, [role="button"] span, a[href] span')) {
      if (label.childElementCount) continue;
      const raw = label.textContent.trim();
      const count = parseCount(raw);
      if (count === null) continue;
      const short = count < 1000 ? String(count) : shortCount.format(count);
      if (short !== raw) {
        keep.add(label);
        if (label.getAttribute("data-bxl-short-count") !== short) {
          label.setAttribute("data-bxl-short-count", short);
        }
      }
    }
    for (const label of row.querySelectorAll("[data-bxl-short-count]")) {
      if (!keep.has(label)) label.removeAttribute("data-bxl-short-count");
    }
  }

  function classifyActions(row, narrow) {
    row.toggleAttribute("data-bxl-narrow-actions", narrow);
    for (const item of row.children) {
      const has = selector => item.matches(selector) || item.querySelector(selector);
      let kind = null;
      if (has('[data-testid="reply"]')) kind = "reply";
      else if (has('[data-testid="retweet"]')) kind = "retweet";
      else if (has('[data-testid="like"], [data-testid="unlike"]')) kind = "like";
      else if (has('[data-testid="share"]')) kind = "share";
      else if (has('[data-testid="bookmark"]')) kind = "bookmark";
      else if (has('[data-testid="analytics"]') || has('a[href*="/analytics"]')) kind = "analytics";
      else if (has('[data-testid*="grok" i], [aria-label*="Grok" i], [aria-label*="Ask Grok" i], [title*="Grok" i]')) kind = "grok";
      if (kind && item.getAttribute("data-bxl-action-kind") !== kind) item.setAttribute("data-bxl-action-kind", kind);
      else if (!kind && item.hasAttribute("data-bxl-action-kind")) item.removeAttribute("data-bxl-action-kind");
    }
  }

  function fitActions(grid) {
    const rows = new Set(grid?.querySelectorAll(
      '[data-bxl-cell="tweet"] article [role="group"]:has([data-testid="reply"], [data-testid="like"], [data-testid="unlike"])'
    ));
    for (const row of actionRows.keys()) {
      if (rows.has(row)) continue;
      actionResize?.unobserve(row);
      resetActions(row);
      actionRows.delete(row);
    }
    const pending = [];
    for (const row of rows) {
      const state = actionRows.get(row);
      if (state && !state.dirty && actionResize) continue;
      if (!state) actionResize?.observe(row);
      actionRows.set(row, { width: state?.width, dirty: false });
      pending.push([row, row.getBoundingClientRect().width <= 420]);
    }
    // Finish all width reads before changing any button visibility.
    for (const [row, narrow] of pending) {
      compactActions(row);
      classifyActions(row, narrow);
    }
  }

  function restore() {
    emptySince = null;
    fitActions(null);
    videos.clear();
    document.documentElement.removeAttribute(FLAG);
    document.documentElement.removeAttribute("data-bxl-path");
    layout.clear();
    for (const element of ownedElements) {
      for (const attribute of OWNED) element.removeAttribute(attribute);
    }
    ownedElements.clear();
  }

  function followRecommendations(cells, tweets) {
    const result = new Set();
    let group = [];
    const flush = () => {
      const hasPeople = group.some(cell => cell.matches(FOLLOW_CONTENT) || cell.querySelector(FOLLOW_CONTENT));
      for (const cell of group) {
        const explicit = cell.matches(FOLLOW_CONTENT) || cell.querySelector(FOLLOW_CONTENT);
        // X may split the heading, people and More link into separate native
        // cells. Context identifies headings without hiding unrelated loaders.
        const heading = cell.querySelector('h1, h2, h3, [role="heading"]');
        const controls = cell.querySelector('button, [role="button"], [role="progressbar"], [role="alert"], [role="status"]');
        if (explicit || FOLLOW_TITLES.has(cell.textContent.trim()) || (hasPeople && heading && !controls)) result.add(cell);
      }
      group = [];
    };
    for (const cell of cells) {
      if (tweets.has(cell)) flush();
      else group.push(cell);
    }
    flush();
    return result;
  }

  function update() {
    frame = 0;
    lastPath = routeKey();
    if (collectionPath !== routeKey()) {
      videos.clear();
      layout.forget();
      collectionPath = routeKey();
    }
    if (!useGrid()) {
      if (document.documentElement.hasAttribute(FLAG) || ownedElements.size) restore();
      return;
    }

    const primary = document.querySelector('[data-testid="primaryColumn"]');
    const main = primary?.closest("main");
    if (!main) {
      if (ownedElements.size) restore();
      return;
    }

    // People-only search results, empty profiles and profile headers retain X's
    // native layout until an actual tweet timeline is mounted.
    const candidates = new Map();
    const articles = new Map();
    for (const article of primary.querySelectorAll('article[data-testid="tweet"]')) {
      const cell = article.closest('[data-testid="cellInnerDiv"]');
      if (!cell || !primary.contains(cell)) continue;
      articles.set(cell, article);
      const parent = cell.parentElement;
      candidates.set(parent, (candidates.get(parent) || 0) + 1);
    }
    const grid = [...candidates].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!grid) {
      // X may recycle the entire window between pages. Retain the timeline's
      // geometry during that handoff, but still restore a real empty state.
      const previous = layout.grid;
      if (previous?.dataset.bxlLayout === "virtual" && primary.contains(previous)) {
        // A recycled tweet wrapper can now contain only the loading controls.
        // Release its short measurement slot while keeping the placement cache.
        for (const cell of previous.children) {
          cell.removeAttribute("data-bxl-cell");
          cell.removeAttribute("data-bxl-index");
          cell.removeAttribute("data-bxl-thread");
        }
        if (previous.matches(LOADING) || previous.querySelector(LOADING)) {
          emptySince = null;
          return;
        }
        emptySince ??= performance.now();
        if (performance.now() - emptySince < 1000) return;
      }
      if (ownedElements.size) restore();
      return;
    }
    emptySince = null;

    // Remove detached nodes from our bookkeeping, without changing X-owned styles.
    for (const element of ownedElements) {
      if (!element.isConnected) {
        for (const attribute of OWNED) element.removeAttribute(attribute);
        ownedElements.delete(element);
      }
    }

    if (!document.documentElement.hasAttribute(FLAG)) document.documentElement.setAttribute(FLAG, "");
    if (document.documentElement.getAttribute("data-bxl-path") !== routeKey()) {
      document.documentElement.setAttribute("data-bxl-path", routeKey());
    }
    mark(primary, "data-bxl-primary");
    mark(main, "data-bxl-main");
    if (main.parentElement) mark(main.parentElement, "data-bxl-shell");
    const nav = [...main.parentElement.children].find(element => element.matches("header"));
    for (const element of ownedElements) {
      if (element !== nav) element.removeAttribute("data-bxl-nav");
    }
    if (nav) mark(nav, "data-bxl-nav");
    for (let wrapper = primary.parentElement; wrapper && wrapper !== main;
      wrapper = wrapper.parentElement) {
      mark(wrapper, "data-bxl-wrapper");
    }

    const sidebars = new Set(document.querySelectorAll('[data-testid="sidebarColumn"]'));
    // Some X layouts omit sidebarColumn. Hide the sibling rail containing its
    // search/trend/follow modules, keeping the tweet column and left navigation.
    for (let column = primary; column && column !== main; column = column.parentElement) {
      for (const sibling of column.parentElement.children) {
        if (sibling !== column && (sibling.matches(SIDEBAR_CONTENT) || sibling.querySelector(SIDEBAR_CONTENT))) {
          sidebars.add(sibling);
        }
      }
    }
    for (const element of ownedElements) {
      if (element.hasAttribute("data-bxl-sidebar") && !sidebars.has(element)) {
        element.removeAttribute("data-bxl-sidebar");
      }
    }
    for (const sidebar of sidebars) mark(sidebar, "data-bxl-sidebar");

    // Group by native timeline parent. Do not move/clone React nodes: the existing
    // links, video controls, and like buttons retain their original event handlers.
    // Widen the whole path to the feed, not just the grid itself. X can place
    // narrow, right-aligned flex wrappers between primaryColumn and the cells.
    const feedWrappers = new Set();
    for (let wrapper = grid?.parentElement; wrapper && wrapper !== primary;
      wrapper = wrapper.parentElement) {
      feedWrappers.add(wrapper);
    }
    for (const element of ownedElements) {
      if (!feedWrappers.has(element)) element.removeAttribute("data-bxl-feed");
    }
    for (const wrapper of feedWrappers) mark(wrapper, "data-bxl-feed");
    // Profile chrome spans the feed, but its banner/portrait must not scale up
    // with the wide timeline. Identify only the profile's own photo links.
    const profileHeaders = new Set();
    if (BxlPages.pageType(location.pathname) === "profile") {
      for (let branch = grid; branch && branch !== primary; branch = branch.parentElement) {
        for (const sibling of branch.parentElement.children) {
          if (sibling !== branch && !sibling.hasAttribute("data-bxl-tail")) profileHeaders.add(sibling);
        }
      }
    }
    for (const element of ownedElements) {
      if (!profileHeaders.has(element)) element.removeAttribute("data-bxl-profile-header");
    }
    for (const header of profileHeaders) mark(header, "data-bxl-profile-header");
    const covers = new Set();
    const avatars = new Set();
    const overlaps = new Set();
    const handle = (location.pathname.split('/')[1] || "").toLowerCase();
    for (const header of profileHeaders) {
      const cached = profileCache.get(header);
      if (cached?.handle === handle) {
        for (const element of cached.covers) covers.add(element);
        for (const element of cached.avatars) avatars.add(element);
        for (const element of cached.overlaps) overlaps.add(element);
        continue;
      }
      const localCovers = new Set(), localAvatars = new Set(), localOverlaps = new Set();
      // Collect per-header results so subsequent updates avoid geometry reads.
      for (const link of header.querySelectorAll('a[href]')) {
        const path = new URL(link.href, location.href).pathname.toLowerCase();
        if (path === `/${handle}/header_photo`) {
          localCovers.add(link);
          // Some X versions put the banner height on a separate wrapper.
          if (link.parentElement.children.length === 1) localCovers.add(link.parentElement);
        } else if (path === `/${handle}/photo`) {
          localAvatars.add(link);
          if (parseFloat(getComputedStyle(link).marginTop) < 0) localOverlaps.add(link);
          // X also renders the photo inside a percentage-sized outer frame.
          // Sizing only its link leaves the frame's height and negative margin
          // based on the expanded feed width, moving the photo off the banner.
          for (let frame = link.parentElement; frame && frame !== header;
            frame = frame.parentElement) {
            const negativeMargin = parseFloat(getComputedStyle(frame).marginTop) < 0;
            const frameWidth = frame.getBoundingClientRect().width;
            const parentWidth = frame.parentElement.getBoundingClientRect().width;
            const photoOnly = frame.querySelectorAll('a[href]').length === 1 &&
              !frame.querySelector('button, [role="button"]');
            const ratio = parentWidth ? frameWidth / parentWidth : 0;
            if (negativeMargin) localOverlaps.add(frame);
            if (photoOnly && (negativeMargin || frame.hasAttribute('data-bxl-profile-avatar') ||
              (ratio >= 0.2 && ratio <= 0.3))) {
              localAvatars.add(frame);
              break;
            }
            if (negativeMargin || !photoOnly) break;
          }
        }
      }
      // Empty headers have no photo link, but retain X's one-third-width spacer.
      for (const spacer of header.querySelectorAll('[style*="padding-bottom"]')) {
        const padding = spacer.style.paddingBottom;
        if (padding.endsWith('%') && Math.abs(parseFloat(padding) - 100 / 3) < 0.1 &&
          spacer.parentElement.children.length <= 2) localCovers.add(spacer.parentElement);
      }
      profileCache.set(header, { handle, covers: localCovers, avatars: localAvatars, overlaps: localOverlaps });
      for (const element of localCovers) covers.add(element);
      for (const element of localAvatars) avatars.add(element);
      for (const element of localOverlaps) overlaps.add(element);
    }
    for (const [name, elements] of [["data-bxl-profile-cover", covers],
      ["data-bxl-profile-avatar", avatars], ["data-bxl-profile-overlap", overlaps]]) {
      for (const element of ownedElements) if (!elements.has(element)) element.removeAttribute(name);
      for (const element of elements) mark(element, name);
    }
    for (const oldGrid of primary.querySelectorAll("[data-bxl-grid]")) {
      if (oldGrid !== grid) {
        oldGrid.removeAttribute("data-bxl-grid");
        for (const cell of oldGrid.children) cell.removeAttribute("data-bxl-cell");
      }
    }
    mark(grid, "data-bxl-grid");
    // Leave X's standalone pagination sentinels in their native coordinate
    // system. Only timeline cells participate in the extension's layout.
    const cells = [...grid.children].filter(cell => {
      if (cell.matches('[data-testid="cellInnerDiv"]')) return true;
      cell.removeAttribute("data-bxl-cell");
      return false;
    });
    const recommendations = followRecommendations(cells, articles);
    for (const cell of cells) {
      const tweet = articles.get(cell);
      const suggestion = recommendations.has(cell) && !cell.matches(LOADING) && !cell.querySelector(LOADING);
      mark(cell, "data-bxl-cell", tweet ? "tweet" : suggestion ? "recommendation" : "other");
      if (!tweet) {
        cell.removeAttribute("data-bxl-index");
        cell.removeAttribute("data-bxl-thread");
      }
    }
    layout.update(grid, articles);
    fitActions(grid);
    videos.update(grid);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  // Ignore our own data attributes; observing them would create an update loop.
  const observer = new MutationObserver(records => {
    if (!useGrid()) {
      if (document.documentElement.hasAttribute(FLAG)) schedule();
      return;
    }
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    for (const record of records) {
      const element = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!element) continue;
      if (primary && !primary.contains(element)) {
        const relevant = '[data-testid="primaryColumn"], [data-testid="sidebarColumn"], ' + SIDEBAR_CONTENT + ', [data-bxl-sidebar]';
        const mountsPrimary = record.type === "childList" && [...record.addedNodes, ...record.removedNodes].some(node =>
          node.nodeType === 1 && (node.matches(relevant) || node.querySelector(relevant)));
        if (!mountsPrimary) continue;
      }
      const header = element.closest("[data-bxl-profile-header]");
      if (header) profileCache.delete(header);
      if (record.type === "childList" || record.attributeName === "data-testid" || record.attributeName === "href") {
        layout.invalidateConnectors(element);
      }
      const row = element.closest('[role="group"]');
      const state = actionRows.get(row);
      if (state && record.target === row && record.attributeName === "style") continue;
      if (state) state.dirty = true;
      if (state || (record.type !== "characterData" &&
          (record.attributeName !== "style" || layout.styleChanged(record.target)))) schedule();
    }
  });
  document.addEventListener("bxl-replies", event => {
    if (typeof event.detail !== "string" || event.detail.length > 250000) return;
    try {
      layout.rememberReplies(JSON.parse(event.detail));
    } catch { /* Ignore malformed page events. */ }
  });
  document.dispatchEvent(new CustomEvent("bxl-grid-ready"));
  addEventListener("popstate", schedule);
  addEventListener("resize", () => {
    for (const header of document.querySelectorAll("[data-bxl-profile-header]")) profileCache.delete(header);
    schedule();
  });
  if (window.navigation) window.navigation.addEventListener("navigatesuccess", schedule);
  function startWatching() {
    if (routeTimer) return;
    observer.observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-testid", "style", "autoplay", "href", "aria-busy", "role"]
    });
    // Fallback for history.pushState() in older Chrome / SPA transitions with no DOM change.
    routeTimer = setInterval(() => {
      if (lastPath !== routeKey() || (emptySince !== null && performance.now() - emptySince >= 1000)) schedule();
    }, 500);
    schedule();
  }
  addEventListener("pagehide", () => {
    observer.disconnect();
    fitActions(null);
    layout.suspend();
    videos.clear();
    cancelAnimationFrame(frame);
    frame = 0;
    clearInterval(routeTimer);
    routeTimer = 0;
  });
  addEventListener("pageshow", startWatching);
  startWatching();

  try {
    chrome.storage.local.get({ enabled: true, pageModes: BxlPages.defaults, layoutOptions: BxlPages.layoutDefaults }, (settings) => {
      enabled = chrome.runtime.lastError ? true : settings.enabled !== false;
      pageModes = BxlPages.normalize(settings.pageModes);
      layout.setOptions(BxlPages.normalizeLayout(settings.layoutOptions));
      schedule();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && (changes.enabled || changes.pageModes || changes.layoutOptions)) {
        if (changes.enabled) enabled = changes.enabled.newValue !== false;
        if (changes.pageModes) pageModes = BxlPages.normalize(changes.pageModes.newValue);
        if (changes.layoutOptions) layout.setOptions(BxlPages.normalizeLayout(changes.layoutOptions.newValue));
        schedule();
      }
    });
  } catch {
    // An extension reload can invalidate an old content script. The default is usable.
    enabled = true;
    schedule();
  }
})();
