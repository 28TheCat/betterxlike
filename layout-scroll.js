(() => {
  "use strict";
  globalThis.BxlLayoutParts.withScroll = Base => class extends Base {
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

  };
})();
