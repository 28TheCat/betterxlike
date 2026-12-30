(() => {
  "use strict";
  globalThis.BxlLayoutParts.withMeasurements = Base => class extends Base {
    initResize() {
      this.resize = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
        let changed = false;
        for (const { target, borderBoxSize } of entries) {
          // The initial notification often repeats the synchronous measurement.
          const cached = this.measuredCards.get(target);
          if (cached && cached.height === borderBoxSize?.[0]?.blockSize) continue;
          this.measuredCards.delete(target);
          this.connectorCache.delete(target);
          changed = true;
        }
        if (changed) this.schedule();
      }) : null;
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

    observe(element) {
      if (!this.observed.has(element)) {
        this.resize?.observe(element, { box: "border-box" });
        this.observed.add(element);
      }
    }

  };
})();
