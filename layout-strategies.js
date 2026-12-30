(() => {
  "use strict";
  // Breakpoints use the timeline width after X's navigation takes its share.
  function columnMetrics(width, { maxColumns = 4, gap = 16 } = {}) {
    const thresholds = [0, 0, 540, 800, 1060, 1320];
    let columns = 1;
    for (let count = 2; count <= Math.min(5, maxColumns); count++) {
      if (width >= thresholds[count] + (gap - 16) * (count - 1)) columns = count;
    }
    const padding = Math.min(16, Math.floor(width / 20));
    const innerWidth = width - 2 * padding;
    const cardWidth = (innerWidth - gap * (columns - 1)) / columns;
    const left = Array.from({ length: columns }, (_, i) => padding + i * (cardWidth + gap));
    return { width, columns, gap, padding, innerWidth, cardWidth, left };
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

    plan({ records, tweets, columns, gap = 16, indices, positions, heights }) {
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
      const slotHeight = record => Math.ceil(((this.rows.get(record.row) || 320) + gap) / columns);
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

    setBounded(map, key, value, limit = 4096) {
      map.delete(key);
      map.set(key, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    }

    // Index shifts do not change a tweet's column or its last known offsets.
    orderChanged(removed = []) {
      for (const key of removed) {
        this.assignments.delete(key);
        this.placements.delete(key);
      }
    }

    plan({ records, columns, cardWidth, gap = 16, virtual, gridRect, positions }) {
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
          this.setBounded(this.assignments, record.key, record.column);
          record.top = bottoms[record.column];
          const before = virtual && !reuse ? bottoms.map(y => y - cursor) : null;
          const extent = record.height + gap;
          bottoms[record.column] += extent;
          record.slot = extent / columns;
          if (virtual && (!reuse || entry.height !== record.height)) {
            // Recompute the mounted suffix without losing offscreen anchors.
            this.setBounded(this.placements, record.key, {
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

  globalThis.BxlLayoutParts = { columnMetrics, RowGridStrategy, MasonryStrategy };
})();
