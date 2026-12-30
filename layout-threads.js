(() => {
  "use strict";
  globalThis.BxlLayoutParts.withThreads = Base => class extends Base {
    invalidateConnectors(element) {
      const card = element.closest("[data-bxl-card]");
      if (card) this.connectorCache.delete(card);
      else if (element.hasAttribute("data-bxl-cell")) {
        for (const child of element.children) this.connectorCache.delete(child);
      }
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
      const cached = this.connectorCache.get(record.card);
      if (cached?.article === record.article && cached.width === this.metrics?.cardWidth) {
        return record.lines = cached.lines;
      }
      const lines = record.lines = { above: false, below: false };
      this.connectorCache.set(record.card, { article: record.article, width: this.metrics?.cardWidth, lines });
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
          for (const key of group.keys) {
            this.threads.delete(key);
            this.threads.set(key, entry);
          }
          while (this.threads.size > 20000) this.threads.delete(this.threads.keys().next().value);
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

  };
})();
