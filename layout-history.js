(() => {
  "use strict";
  globalThis.BxlLayoutParts.withHistory = Base => class extends Base {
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

    rebuildPositions() {
      this.positions.clear();
      for (const [key, index] of this.indices) this.positions.set(index, key);
    }

    trimHistory(tweets) {
      const limit = 20000;
      if (this.indices.size <= limit || !tweets.length) return;
      const mounted = new Set(tweets.map(tweet => tweet.key));
      // Keep the most recently inserted history and all currently mounted keys.
      for (const [key, index] of this.indices) {
        if (this.indices.size <= limit) break;
        if (mounted.has(key)) continue;
        this.indices.delete(key);
        this.positions.delete(index);
        this.heights.delete(key);
        this.strategy.orderChanged([key]);
      }
    }

    shiftIndices(start, amount) {
      // Only structural insertions scan the history. Ordinary scroll/resize
      // updates look up the few cached peers of each affected row directly.
      for (const [key, index] of this.indices) {
        if (index >= start) this.indices.set(key, index + amount);
      }
      this.rebuildPositions();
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
      this.rebuildPositions();
      this.nextIndex -= removed;
      this.strategy.orderChanged(deleted);
    }

  };
})();
