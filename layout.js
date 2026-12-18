/* Keep X's absolute offsets and total height under X's control. Divide each
   row's height between its native slots; align child cards within them.
   The number of columns follows the available timeline width. */
(() => {
  "use strict";

  // Breakpoints use the timeline width after X's navigation takes its share.
  function columnMetrics(width) {
    const columns = width >= 1060 ? 4 : width >= 800 ? 3 : width >= 540 ? 2 : 1;
    const gap = 16;
    const padding = Math.min(16, Math.floor(width / 20));
    const innerWidth = width - 2 * padding;
    const cardWidth = (innerWidth - gap * (columns - 1)) / columns;
    const left = Array.from({ length: columns }, (_, i) => padding + i * (cardWidth + gap));
    return { width, columns, padding, innerWidth, cardWidth, left };
  }

  // Strategies receive measured records in timeline order. Assign column, slot
  // and rise to tweets, rise to notices, and return the trailing space in px.
  class RowGridStrategy {
    constructor() {
      this.rows = new Map();
      this.reset();
    }

    reset() {
      this.rows.clear();
      this.columns = 0;
    }

    orderChanged() {
      this.reset();
    }

    plan({ records, tweets, columns, indices, positions, heights }) {
      const first = tweets[0];
      const dirtyRows = new Set();
      for (const record of tweets) {
        record.column = ((record.index % columns) + columns) % columns;
        record.row = Math.floor(record.index / columns);
        if (record.heightChanged) dirtyRows.add(record.row);
      }
      // Include cached peers that are currently unmounted, while allowing a row
      // to shrink again when media collapses or its visible cards become shorter.
      if (this.columns !== columns) {
        this.rows.clear();
        for (const [key, index] of indices) {
          const height = heights.get(key);
          if (height) {
            const row = Math.floor(index / columns);
            this.rows.set(row, Math.max(this.rows.get(row) || 0, height));
          }
        }
        this.columns = columns;
      } else for (const row of dirtyRows) {
        let height = 0;
        for (let column = 0; column < columns; column++) {
          const key = positions.get(row * columns + column);
          height = Math.max(height, heights.get(key) || 0);
        }
        this.rows.set(row, height);
      }
      let expectedTop = records[0]?.rect.top || 0;
      const slotHeight = record => Math.ceil(((this.rows.get(record.row) || 320) + 16) / columns);
      // A mounted window can begin with feedback partway through a cached row.
      let pending = first?.column ? (columns - first.column) * slotHeight(first) : 0;
      let deferredHeight = 0;
      for (const record of records) {
        const correction = record.rect.width > 0 ? expectedTop - record.rect.top : 0;
        if (record.article) {
          const slot = slotHeight(record);
          record.slot = slot;
          record.rise = correction - record.column * slot - deferredHeight;
          expectedTop += slot;
          pending = (columns - 1 - record.column) * slot;
          if (!pending) deferredHeight = 0;
        } else {
          // Full-width feedback belongs below the entire row. Its native height
          // advances later rows, but must not push down peers in this one.
          if (pending) deferredHeight += record.rect.height;
          record.rise = correction + pending;
          expectedTop += record.rect.height;
        }
      }
      return pending;
    }
  }

  class MasonryStrategy {
    constructor() {
      this.flowLayout = "masonry";
      this.reset();
    }

    reset(keepColumns = false) {
      if (!keepColumns) this.assignments = new Map();
      this.placements = new Map();
    }

    // Index shifts do not change a tweet's column or its last known offsets.
    orderChanged(removed = []) {
      for (const key of removed) {
        this.assignments.delete(key);
        this.placements.delete(key);
      }
    }

    plan({ records, columns, cardWidth, virtual, gridRect, positions }) {
      if (this.columns !== columns || this.width !== cardWidth) {
        this.reset(this.columns === columns);
        this.columns = columns;
        this.width = cardWidth;
      }
      // Resume the mounted window with column bottoms relative to its first slot.
      const first = records.find(record => record.article || record.rect.height > 0);
      const resume = virtual && first?.article && first.index > 0;
      const saved = resume && (this.placements.get(first.key)?.before ??
        this.placements.get(positions.get(first.index - 1))?.after);
      const bottoms = saved ? saved.slice() : Array(columns).fill(0);
      const origin = first?.rect.top || 0;
      let cursor = 0;
      let lastTweet;
      for (const record of records) {
        if (record.article) {
          const entry = virtual && this.placements.get(record.key);
          const reuse = entry &&
            entry.before.every((y, i) => Math.abs(y - (bottoms[i] - cursor)) < 0.001);
          record.column = this.assignments.get(record.key) ?? bottoms.indexOf(Math.min(...bottoms));
          this.assignments.set(record.key, record.column);
          record.top = bottoms[record.column];
          const before = virtual && !reuse ? bottoms.map(y => y - cursor) : null;
          const extent = record.height + 16;
          bottoms[record.column] += extent;
          record.slot = extent / columns;
          if (virtual && (!reuse || entry.height !== record.height)) {
            // Recompute the mounted suffix without losing offscreen anchors.
            this.placements.set(record.key, {
              height: record.height,
              before: before || entry.before,
              after: bottoms.map(y => y - cursor - record.slot)
            });
          }
          lastTweet = record;
        } else if (!record.rect.height) {
          // Hidden suggestions and empty placeholders must not level the columns.
          record.top = cursor;
          record.rise = 0;
          continue;
        } else {
          record.top = Math.max(...bottoms);
          // Reserve the gap above a full-width notice in the preceding native
          // slot. X can then remount the notice without the preceding cards.
          // The pagination indicator disappears when the next batch arrives.
          // Move its contents below the tallest column without changing the
          // preceding slot or the column offsets saved for the next page.
          if (virtual && lastTweet && !record.pagination) {
            const gap = Math.max(0, record.top - cursor);
            lastTweet.slot += gap;
            cursor += gap;
            this.placements.get(lastTweet.key).after = Array(columns).fill(0);
            lastTweet = null;
          }
          bottoms.fill(record.top + record.rect.height);
        }
        record.rise = record.top - (record.rect.width ? record.rect.top - origin : cursor);
        cursor += record.article ? record.slot : record.rect.height;
      }
      if (!first) return 0;
      const end = Math.max(...bottoms);
      if (!virtual) return Math.ceil(end);
      // The mounted window can end far above the real end of X's timeline.
      // Only extend the page for content that actually exceeds its lower edge.
      if (gridRect?.height > 0 && first.rect.width > 0) {
        const skipped = first.prefixFraction ? first.prefixFraction * first.slot : 0;
        return Math.max(0, Math.ceil(origin - gridRect.top + end - skipped - gridRect.height));
      }
      return Math.max(0, Math.ceil(end - cursor));
    }
  }

  class VirtualGrid {
    constructor(mark, schedule, strategy = new RowGridStrategy()) {
      this.mark = mark;
      this.schedule = schedule;
      this.styles = new Map();
      this.signatures = new WeakMap();
      this.observed = new Set();
      this.identities = new WeakMap();
      this.identityCounter = 0;
      this.measuredCards = new WeakMap();
      this.cardHeights = new Map();
      this.resize = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
        let changed = false;
        for (const { target, borderBoxSize } of entries) {
          // The initial notification often repeats the synchronous measurement.
          const cached = this.measuredCards.get(target);
          if (cached && cached.height === borderBoxSize?.[0]?.blockSize) continue;
          this.measuredCards.delete(target);
          changed = true;
        }
        if (changed) schedule();
      }) : null;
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
      this.nextIndex = 0;
      this.tail = null;
    }

    get rows() {
      return this.strategy.rows;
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

    suspend() {
      this.previousCards = null;
      this.highlightThread(null);
      this.hoverGroups = new WeakMap();
      this.resize?.disconnect();
      this.observed.clear();
      this.measuredCards = new WeakMap();
    }

    resetMeasurements(keepColumns = false) {
      this.previousCards = null;
      this.measuredCards = new WeakMap();
      this.cardHeights.clear();
      this.heights.clear();
      this.strategy.reset(keepColumns);
    }

    measureCard({ key, card }, fallback) {
      const cached = this.measuredCards.get(card);
      if (cached?.key === key) return cached.height;
      const height = card?.getBoundingClientRect().height || card?.scrollHeight;
      // A remounted card may have no size until X restores its media.
      // Never cache a provisional measurement as a real one.
      if (!height) return this.cardHeights.get(key) || fallback || 320;
      if (this.resize) this.measuredCards.set(card, { key, height });
      this.cardHeights.delete(key);
      this.cardHeights.set(key, height);
      if (this.cardHeights.size > 4096) this.cardHeights.delete(this.cardHeights.keys().next().value);
      return height;
    }

    clear() {
      this.grid?.removeEventListener("pointerover", this.onThreadPointer, true);
      this.grid?.removeEventListener("pointerout", this.onThreadPointer, true);
      if (this.grid) this.orders.set(this.grid, { indices: this.indices, nextIndex: this.nextIndex });
      this.suspend();
      for (const element of [...this.styles.keys()]) this.release(element);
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

    key(article, occurrences) {
      const timestamp = article.querySelector('a[href*="/status/"] time');
      const link = timestamp?.closest("a") || article.querySelector('a[href*="/status/"]');
      const id = link?.getAttribute("href")?.match(/\/status\/(\d+)/)?.[1];
      if (id) {
        // X can render a pinned post again in its original thread. Separate
        // the two even when only one is mounted, without matching localized text.
        const context = article.querySelector('[data-testid="socialContext"]');
        const key = context ? `context:${id}` : `tweet:${id}`;
        // Even identical copies in one window must never share a slot or height.
        const count = occurrences.get(key) || 0;
        occurrences.set(key, count + 1);
        return count ? `${key}:${count}` : key;
      }
      if (!this.identities.has(article)) this.identities.set(article, `node:${++this.identityCounter}`);
      return this.identities.get(article);
    }

    observe(element) {
      if (!this.observed.has(element)) {
        this.resize?.observe(element, { box: "border-box" });
        this.observed.add(element);
      }
    }

    shiftIndices(start, amount) {
      // Only structural insertions scan the history. Ordinary scroll/resize
      // updates look up the few cached peers of each affected row directly.
      for (const [key, index] of this.indices) {
        if (index >= start) this.indices.set(key, index + amount);
      }
      this.positions = new Map([...this.indices].map(([key, index]) => [index, key]));
      this.nextIndex += amount;
      this.strategy.orderChanged();
    }

    order(tweets) {
      const known = tweets.filter(record => this.indices.has(record.key));
      const slots = known.map(record => this.indices.get(record.key));
      if (slots.some((slot, index) => index && slot < slots[index - 1])) {
        // A same-parent reorder changes visible identities without discarding
        // the order of cached posts that are currently unmounted.
        slots.sort((a, b) => a - b);
        known.forEach((record, index) => {
          this.indices.set(record.key, slots[index]);
          this.positions.set(slots[index], record.key);
        });
        this.strategy.orderChanged();
      }
      let previous;
      for (let i = 0; i < tweets.length;) {
        if (this.indices.has(tweets[i].key)) {
          previous = this.indices.get(tweets[i++].key);
          continue;
        }
        let end = i + 1;
        while (end < tweets.length && !this.indices.has(tweets[end].key)) end++;
        const count = end - i;
        let start = previous !== undefined ? previous + 1 :
          end < tweets.length ? this.indices.get(tweets[end].key) - count : this.nextIndex;
        if (start < 0) {
          this.shiftIndices(0, -start);
          start = 0;
        } else if (Array.from({ length: count }, (_, offset) => start + offset)
          .some(index => this.positions.has(index))) {
          this.shiftIndices(start, count);
        }
        for (; i < end; i++) {
          this.indices.set(tweets[i].key, start);
          this.positions.set(start, tweets[i].key);
          previous = start++;
        }
        this.nextIndex = Math.max(this.nextIndex, start);
      }
      this.compact(tweets);
    }

    compact(tweets) {
      if (tweets.length < 2) return;
      const start = this.indices.get(tweets[0].key);
      const end = this.indices.get(tweets[tweets.length - 1].key);
      const removed = end - start + 1 - tweets.length;
      if (removed <= 0) return;
      // X mounts a contiguous window. Missing identities *inside* that window
      // were removed/replaced (for example a refreshed ad), not scrolled away.
      // Retaining their slots leaves holes in rows and gives adjacent native
      // cells incompatible slot heights/rises. Keep history outside the window.
      const mounted = new Set(tweets.map(record => record.key));
      const deleted = [];
      for (const [key, index] of this.indices) {
        if (index >= start && index <= end && !mounted.has(key)) {
          this.indices.delete(key);
          this.heights.delete(key);
          this.cardHeights.delete(key);
          deleted.push(key);
        } else if (index > end) this.indices.set(key, index - removed);
      }
      tweets.forEach((record, index) => this.indices.set(record.key, start + index));
      this.positions = new Map([...this.indices].map(([key, index]) => [index, key]));
      this.nextIndex -= removed;
      this.strategy.orderChanged(deleted);
    }

    rememberReplies(pairs) {
      if (!Array.isArray(pairs)) return;
      let changed = false;
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length !== 2 ||
            !pair.every(id => typeof id === "string" && /^\d{1,20}$/.test(id))) continue;
        const [id, parent] = pair;
        if (id === parent || this.parents.get(id) === parent) continue;
        this.parents.set(id, parent);
        if (this.parents.size > 20000) this.parents.delete(this.parents.keys().next().value);
        changed = true;
      }
      if (changed) this.schedule();
    }

    // X can mount a cached timeline without sending its reply IDs again.
    // Compare each connector with its own avatar, since the cards can already
    // be in different columns. A single line is not enough to join two posts.
    connectors(record) {
      if (record.lines) return record.lines;
      const lines = record.lines = { above: false, below: false };
      const avatar = record.article.querySelector(
        '[data-testid^="UserAvatar-Container-"], [data-testid="Tweet-User-Avatar"] img, img[src*="/profile_images/"]'
      ) || record.article.querySelector('[data-testid="Tweet-User-Avatar"]');
      if (!avatar) return lines;
      const face = avatar.getBoundingClientRect();
      if (face.width < 16 || face.height < 16) return lines;
      const box = record.card.getBoundingClientRect();
      const center = face.left + face.width / 2;
      for (const line of record.card.querySelectorAll('div:empty, span:empty')) {
        const rect = line.getBoundingClientRect();
        if (rect.width < 1 || rect.width > 4 || rect.height < 4 ||
            Math.abs(rect.left + rect.width / 2 - center) > 2) continue;
        const style = getComputedStyle(line);
        if (style.visibility === "hidden" || style.opacity === "0" ||
            (style.backgroundColor === "rgba(0, 0, 0, 0)" && !parseFloat(style.borderInlineStartWidth))) continue;
        if (rect.top <= box.top + 4 && Math.abs(rect.bottom - face.top) <= 10) lines.above = true;
        if (rect.bottom >= box.bottom - 4 && Math.abs(rect.top - face.bottom) <= 10) lines.below = true;
      }
      return lines;
    }

    linked(previous, record) {
      if (!previous?.article || !record.article) return false;
      const id = record.key.match(/^(?:tweet|context):(\d+)/)?.[1];
      const before = previous.key.match(/^(?:tweet|context):(\d+)/)?.[1];
      if (id && id === before) return false;
      const parent = this.parents.get(id);
      if (parent && before && parent !== before) return false;
      if (parent && parent === before && previous.key === 'tweet:' + before && record.key === 'tweet:' + id) return true;
      return this.connectors(record).above && this.connectors(previous).below;
    }

    // Keep React's cells intact. Only adjacent posts share a planning record.
    group(records, virtual) {
      const groups = [];
      this.hoverGroups = new WeakMap();
      let hoveredCard;
      const mounted = new Set(records.map(record => record.key));
      let previous;
      for (const record of records) {
        if (this.linked(previous, record)) {
          groups.at(-1).members.push(record);
        } else {
          groups.push({ ...record, members: [record] });
        }
        previous = record;
      }
      for (const group of groups) {
        if (!group.article) continue;
        const members = group.members;
        // X owns each post's click targets. Share only the visual hover state.
        if (members.length > 1) {
          const cards = members.map(member => member.card);
          for (const card of cards) {
            this.hoverGroups.set(card, cards);
            if (card.matches(":hover")) hoveredCard = card;
          }
        }
        const keys = members.map(m => m.key);
        // A virtual window can start/end inside a previously measured chain.
        const cached = virtual && this.threads.get(group.key);
        const start = cached ? cached.keys.indexOf(group.key) : 0;
        const prefix = group === groups[0] && start > 0 && !this.atNativeStart(group.cell)
          ? cached.keys.slice(0, start) : [];
        const last = virtual && this.threads.get(keys.at(-1));
        const suffix = last && group === groups.at(-1) ? last.keys.slice(last.keys.indexOf(keys.at(-1)) + 1) : [];
        group.keys = [
          ...(prefix.some(key => mounted.has(key)) ? [] : prefix),
          ...keys,
          ...(suffix.some(key => mounted.has(key)) ? [] : suffix)
        ];
        group.key = group.keys[0];
        // A chain can span unmounted cells. Keep its identity across a resize,
        // but only reuse heights measured at the current card width.
        const width = this.metrics.cardWidth;
        group.sizes = new Map([
          ...(cached?.width === width ? cached.sizes : []),
          ...(last?.width === width ? last.sizes : [])
        ]);
        if (cached && group.keys.length === 1) this.threads.delete(group.key);
        if (virtual && group.keys.length > 1) {
          const entry = { keys: group.keys, sizes: group.sizes, width };
          for (const key of group.keys) this.threads.set(key, entry);
        }
        members.forEach((m, i) => {
          const oldPosition = m.cell.getAttribute("data-bxl-thread");
          if (members.length > 1) this.mark(m.cell, "data-bxl-thread", !i ? "first" : i === members.length - 1 ? "last" : "middle");
          else m.cell.removeAttribute("data-bxl-thread");
          if (oldPosition !== m.cell.getAttribute("data-bxl-thread")) this.measuredCards.delete(m.card);
        });
      }
      this.highlightThread(hoveredCard);
      return groups;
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

    atNativeStart(cell) {
      if (!cell) return false;
      const transform = cell.style.transform;
      // Only use an explicit X-owned offset. Newly mounted cells may not have
      // been positioned yet, and an unpositioned cell is not a refresh signal.
      if (!transform && !cell.style.top) return false;
      let y = 0;
      if (transform && transform !== "none") {
        if (typeof DOMMatrixReadOnly === "function") {
          try { y = new DOMMatrixReadOnly(transform).m42; } catch { return false; }
        } else {
          const translated = transform.match(/^translateY\(([-\d.]+)px\)$/) ||
            transform.match(/^translate3d\([^,]+,\s*([-\d.]+)px,/);
          if (!translated) return false;
          y = Number(translated[1]);
        }
      }
      return Math.abs(y + (parseFloat(cell.style.top) || 0)) < 1;
    }

    scrollCorrection(records, virtual, gridRect) {
      // Grid-relative coordinates exclude scrolling and changes above the grid.
      // Keep only mounted posts, never DOM nodes or the full timeline history.
      const y = window.scrollY;
      const previous = this.previousCards;
      const next = this.previousCards = new Map();
      let distance = Infinity, delta = 0, resized = false;
      for (const record of records) {
        if (!record.article) continue;
        const top = virtual ? record.rect.top + record.rise - gridRect.top : record.top;
        const { height, column } = record;
        next.set(record.key, { top, height, column });
        const old = previous?.get(record.key);
        if (!old || old.column !== column) continue;
        if (old.height !== height) resized = true;
        const viewportTop = old.top + gridRect.top;
        if (viewportTop + old.height <= 0 || viewportTop >= window.innerHeight) continue;
        if (Math.abs(viewportTop) < distance) {
          distance = Math.abs(viewportTop);
          delta = top - old.top;
        }
      }
      return y > 0 && resized && Math.abs(delta) >= 1 ? delta : 0;
    }

    update(grid) {
      if (grid !== this.grid) {
        this.clear();
        this.grid = grid;
        grid?.addEventListener("pointerover", this.onThreadPointer, true);
        grid?.addEventListener("pointerout", this.onThreadPointer, true);
        const saved = grid && this.orders.get(grid);
        if (saved) {
          this.indices = saved.indices;
          this.nextIndex = saved.nextIndex;
          this.positions = new Map([...this.indices].map(([key, index]) => [index, key]));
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
        const article = cell.querySelector('article[data-testid="tweet"]');
        const card = article ? [...cell.children].find(child => child === article || child.contains(article)) : cell.firstElementChild;
        if (card) this.mark(card, "data-bxl-card");
        return { cell, article, card, key: article ? this.key(article, occurrences) : null };
      });
      const current = new Set([grid, ...cells, ...records.map(record => record.card).filter(Boolean)]);
      if (this.tail) current.add(this.tail);
      for (const element of [...this.styles.keys()]) if (!current.has(element)) this.release(element);
      for (const element of [...this.observed]) {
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
        const next = columnMetrics(available);
        if (this.metrics && (next.columns !== this.metrics.columns ||
            next.cardWidth !== this.metrics.cardWidth)) {
          this.resetMeasurements(next.columns === this.metrics.columns);
        }
        this.metrics = next;
      }
      const { columns, padding, innerWidth, cardWidth, left } = this.metrics;
      this.set(grid, "--bxl-columns", String(columns));
      this.set(grid, "--bxl-padding", `${padding}px`);

      if (mode === "flow") {
        for (const element of [...this.styles.keys()]) if (element !== grid) this.release(element);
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
        this.nextIndex = 0;
      }
      this.order(tweets);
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
        records: groups, tweets, columns, cardWidth, virtual,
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
