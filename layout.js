/* Keep X's absolute offsets and total height under X's control. Divide each
   row's height between its native slots; align child cards within them.
   The number of columns follows the available timeline width. */
(() => {
  "use strict";

  const { columnMetrics, RowGridStrategy, MasonryStrategy,
    withHistory, withThreads, withScroll, withMeasurements } = globalThis.BxlLayoutParts;
  const GridBase = withMeasurements(withScroll(withThreads(withHistory(class {}))));
  class VirtualGrid extends GridBase {
    constructor(mark, schedule, strategy = new RowGridStrategy()) {
      super();
      this.mark = mark;
      this.schedule = schedule;
      this.styles = new Map();
      this.signatures = new WeakMap();
      this.observed = new Set();
      this.identities = new WeakMap();
      this.identityCounter = 0;
      this.measuredCards = new WeakMap();
      this.connectorCache = new WeakMap();
      this.cardHeights = new Map();
      this.initResize();
      this.grid = null;
      this.metrics = null;
      this.indices = new Map();
      this.positions = new Map();
      this.orders = new WeakMap();
      this.parents = new Map();
      this.threads = new Map();
      this.hoverGroups = new WeakMap();
      this.hoveredGroup = null;
      this.onThreadPointer = event => {
        if (event.pointerType === "touch") return;
        const target = event.type === "pointerout" ? event.relatedTarget : event.target;
        this.highlightThread(target?.closest?.("[data-bxl-card]"));
      };
      this.heights = new Map();
      this.strategy = strategy;
      this.options = { maxColumns: 4, gap: 16 };
      this.nextIndex = 0;
      this.tail = null;
    }

    get rows() {
      return this.strategy.rows;
    }

    setOptions(options) {
      if (this.options.maxColumns === options.maxColumns && this.options.gap === options.gap) return;
      this.options = { ...options };
      this.metrics = null;
      this.resetMeasurements();
      this.schedule();
    }

    setStrategy(strategy) {
      if (strategy === this.strategy) return;
      this.previousCards = null;
      strategy.reset();
      this.strategy = strategy;
      this.schedule();
    }

    styleChanged(element) {
      // Mutations arrive after our writes. Compare the complete final attribute
      // once, including plugin properties that React may have removed.
      return this.signatures.has(element) && this.signatures.get(element) !== element.getAttribute("style");
    }

    set(element, property, value) {
      let saved = this.styles.get(element);
      if (!saved) this.styles.set(element, saved = new Map());
      if (!saved.has(property)) saved.set(property, {
        value: element.style.getPropertyValue(property),
        priority: element.style.getPropertyPriority(property)
      });
      if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
    }

    release(element) {
      for (const [property, saved] of this.styles.get(element) || []) {
        if (saved.value) element.style.setProperty(property, saved.value, saved.priority);
        else element.style.removeProperty(property);
      }
      this.styles.delete(element);
      this.signatures.delete(element);
      element.removeAttribute("data-bxl-card");
      element.removeAttribute("data-bxl-index");
      element.removeAttribute("data-bxl-thread");
      this.resize?.unobserve(element);
      this.measuredCards.delete(element);
      this.observed.delete(element);
    }

    highlightThread(card) {
      const next = this.hoverGroups.get(card) || null;
      if (next === this.hoveredGroup) return;
      for (const member of this.hoveredGroup || []) {
        if (!next?.includes(member)) member.removeAttribute("data-bxl-thread-hover");
      }
      for (const member of next || []) this.mark(member, "data-bxl-thread-hover");
      this.hoveredGroup = next;
    }

    clear() {
      this.grid?.removeEventListener("pointerover", this.onThreadPointer, true);
      this.grid?.removeEventListener("pointerout", this.onThreadPointer, true);
      if (this.grid) this.orders.set(this.grid, { indices: this.indices, nextIndex: this.nextIndex });
      this.suspend();
      for (const element of this.styles.keys()) this.release(element);
      this.grid?.removeAttribute("data-bxl-layout");
      this.tail?.remove();
      this.tail = null;
      this.grid = null;
      this.metrics = null;
      this.indices = new Map();
      this.positions.clear();
      this.resetMeasurements();
      this.threads.clear();
      this.nextIndex = 0;
    }

    forget() {
      this.clear();
      this.orders = new WeakMap();
    }

    layoutFlow(groups, columns) {
      if (!groups.some(g => g.members.length > 1)) return;
      let row = 1, column = 1;
      for (const group of groups) {
        if (!group.article) {
          if (group.cell.dataset.bxlCell === "recommendation") continue;
          if (column !== 1) row++;
          this.set(group.cell, "grid-row", String(row++));
          column = 1;
          continue;
        }
        let offset = 0;
        for (const member of group.members) {
          this.set(member.cell, "grid-row", String(row));
          this.set(member.cell, "grid-column", String(column));
          this.set(member.cell, "--bxl-thread-offset", offset + "px");
          offset += member.card.getBoundingClientRect().height;
          this.signatures.set(member.cell, member.cell.getAttribute("style"));
        }
        if (++column > columns) { column = 1; row++; }
      }
    }

    update(grid, articles) {
      if (grid !== this.grid) {
        this.clear();
        this.grid = grid;
        grid?.addEventListener("pointerover", this.onThreadPointer, true);
        grid?.addEventListener("pointerout", this.onThreadPointer, true);
        const saved = grid && this.orders.get(grid);
        if (saved) {
          this.indices = saved.indices;
          this.nextIndex = saved.nextIndex;
          this.rebuildPositions();
        }
      }
      if (!grid) return;
      const cells = [...grid.children].filter(cell => cell.hasAttribute("data-bxl-cell"));
      const positionedByUs = grid.getAttribute("data-bxl-layout") === "masonry";
      const virtual = cells.some(cell => cell.style.position === "absolute" ||
        /(?:translate(?:Y|3d)?|matrix(?:3d)?)\(/.test(cell.style.transform) ||
        (!positionedByUs && getComputedStyle(cell).position === "absolute"));
      const mode = virtual ? "virtual" : this.strategy.flowLayout || "flow";
      this.mark(grid, "data-bxl-layout", mode);
      const occurrences = new Map();
      const records = cells.map(cell => {
        const article = articles ? articles.get(cell) : cell.querySelector('article[data-testid="tweet"]');
        const card = article ? [...cell.children].find(child => child === article || child.contains(article)) : cell.firstElementChild;
        if (card) this.mark(card, "data-bxl-card");
        return { cell, article, card, key: article ? this.key(article, occurrences) : null };
      });
      const current = new Set([grid, ...cells, ...records.map(record => record.card).filter(Boolean)]);
      if (this.tail) current.add(this.tail);
      for (const element of this.styles.keys()) if (!current.has(element)) this.release(element);
      for (const element of this.observed) {
        if (!current.has(element)) {
          this.resize?.unobserve(element);
          this.measuredCards.delete(element);
          this.observed.delete(element);
        }
      }
      this.observe(grid);
      for (const { article, cell, card } of records) {
        if (card) this.observe(card);
        if (!article) this.observe(cell);
      }
      const width = grid.getBoundingClientRect().width;
      // ResizeObserver will schedule a new frame when a hidden timeline returns.
      if (!width && this.resize) {
        this.previousCards = null;
        return;
      }
      const available = width || this.metrics?.width || 1060;
      if (available !== this.metrics?.width) {
        const next = columnMetrics(available, this.options);
        if (this.metrics && (next.columns !== this.metrics.columns ||
            next.cardWidth !== this.metrics.cardWidth)) {
          this.resetMeasurements(next.columns === this.metrics.columns);
        }
        this.metrics = next;
      }
      const { columns, padding, innerWidth, cardWidth, left } = this.metrics;
      this.set(grid, "--bxl-columns", String(columns));
      this.set(grid, "--bxl-padding", `${padding}px`);
      this.set(grid, "--bxl-gap", `${this.options.gap}px`);

      if (mode === "flow") {
        for (const element of this.styles.keys()) if (element !== grid) this.release(element);
        this.tail?.remove(); this.tail = null;
        this.layoutFlow(this.group(records, false), columns);
        this.signatures.set(grid, grid.getAttribute("style"));
        return;
      }

      const groups = this.group(records, virtual);
      const tweets = groups.filter(record => record.article);
      // Late reply metadata can combine formerly independent cards. Refill
      // their vacated columns once, without treating media growth as a merge.
      const joined = tweets.findIndex(group =>
        group.keys.slice(1).some(key => this.indices.has(key)));
      if (joined >= 0) this.strategy.orderChanged(tweets.slice(joined + 1).map(group => group.key));
      if (virtual) {
        for (let i = groups.length - 1; i >= 0 && !groups[i].article; i--) {
          const group = groups[i];
          const loader = '[role="progressbar"], [aria-busy="true"]';
          group.pagination = group.cell.matches(loader) || !!group.cell.querySelector(loader);
        }
      }
      const first = tweets[0];
      const anchor = tweets.find(record => this.indices.has(record.key));
      if (first && this.indices.size && this.atNativeStart(first.cell) &&
        (!anchor || this.indices.get(anchor.key) > 0)) {
        // X can replace/crop the home timeline without changing its parent or
        // URL. A native origin with no old head means the old order is obsolete.
        this.indices = new Map();
        this.positions.clear();
        this.resetMeasurements();
        this.threads.clear();
        this.nextIndex = 0;
      }
      this.order(tweets);
      this.trimHistory(tweets);
      for (const record of groups) {
        if (!record.article) {
          this.set(record.cell, "--bxl-width", `${innerWidth}px`);
          this.set(record.cell, "--bxl-left", `${padding}px`);
          continue;
        }
        record.index = this.indices.get(record.key);
        for (const member of record.members) {
          this.mark(member.cell, "data-bxl-index", String(record.index));
          this.set(member.cell, "--bxl-width", `${cardWidth}px`);
        }
      }
      // Read the natural card height after assigning its column width. The card
      // never gets a fixed height, so late images/video/text can resize it.
      for (const record of tweets) {
        record.prefixFraction = record.keys.indexOf(record.members[0].key) / record.keys.length;
        for (const member of record.members) {
          member.height = this.measureCard(member, record.sizes.get(member.key));
          record.sizes.set(member.key, member.height);
        }
        const height = record.keys.reduce((sum, key) => sum + (record.sizes.get(key) || 320), 0);
        record.height = height;
        record.heightChanged = this.heights.get(record.key) !== height;
        this.heights.set(record.key, height);
      }
      // Measure all native slots before applying the strategy's offsets.
      for (const record of records) record.rect = record.cell.getBoundingClientRect();
      for (const group of groups) group.rect = group.members[0].rect;
      const gridRect = grid.getBoundingClientRect();
      const pending = this.strategy.plan({
        records: groups, tweets, columns, cardWidth, gap: this.options.gap, virtual,
        gridRect,
        indices: this.indices, positions: this.positions, heights: this.heights
      });
      // Split the planned slot across native cells, compensating for X's
      // current offsets until its own measurement observer catches up.
      let skipped = 0;
      for (const group of groups) {
        if (!group.article) {
          group.members[0].top = group.top;
          group.members[0].rise = group.rise - skipped;
          continue;
        }
        const slot = group.slot / group.keys.length;
        const start = group.keys.indexOf(group.members[0].key);
        skipped += start * slot;
        let offset = group.keys.slice(0, start).reduce((sum, key) => sum + (group.sizes.get(key) || 320), 0);
        for (const member of group.members) {
          member.column = group.column;
          if (!virtual) member.top = group.top + offset;
          member.slot = slot;
          member.rise = group.rise + group.rect.top - member.rect.top + offset - skipped;
          offset += group.sizes.get(member.key);
        }
      }
      const correction = this.strategy.flowLayout === "masonry"
        ? this.scrollCorrection(records, virtual, gridRect) : 0;
      for (const record of records) {
        if (record.article) {
          this.set(record.cell, "--bxl-left", `${left[record.column]}px`);
          this.set(record.cell, "--bxl-slot-height", `${record.slot}px`);
        }
        if (!virtual) this.set(record.cell, "--bxl-top", `${record.top}px`);
        else if (record.card) this.set(record.card, "--bxl-rise", `${record.rise}px`);
        if (virtual && !record.article) this.set(record.cell, "--bxl-notice-rise", `${record.rise}px`);
        this.signatures.set(record.cell, record.cell.getAttribute("style"));
        if (record.card) this.signatures.set(record.card, record.card.getAttribute("style"));
      }
      if (!virtual) {
        this.tail?.remove();
        this.tail = null;
        this.set(grid, "--bxl-height", `${pending}px`);
      } else {
        // Keep overflow space outside the React-owned timeline.
        if (!this.tail || this.tail.parentElement !== grid.parentElement) {
          this.tail?.remove();
          this.tail = document.createElement("div");
          this.tail.setAttribute("data-bxl-tail", "");
          this.tail.setAttribute("aria-hidden", "true");
          grid.after(this.tail);
        }
        this.set(this.tail, "--bxl-tail-height", `${pending}px`);
      }
      this.signatures.set(grid, grid.getAttribute("style"));
      if (correction) window.scrollBy({ top: correction, behavior: "instant" });
    }
  }
  VirtualGrid.MasonryStrategy = MasonryStrategy;
  VirtualGrid.RowGridStrategy = RowGridStrategy;
  globalThis.BxlVirtualGrid = VirtualGrid;
})();
