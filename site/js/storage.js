// ベスト記録と苦手な文字の統計を localStorage に保存する。
const STORAGE_KEY = 'flick-meigen:v1';
export const BEST_LIMIT = 5;

function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function emptyData() {
  return { best: [], charStats: {} };
}

export function createStore(backend = browserStorage()) {
  function load() {
    try {
      const data = JSON.parse(backend?.getItem(STORAGE_KEY) ?? 'null');
      if (!data || typeof data !== 'object') return emptyData();
      return {
        best: Array.isArray(data.best) ? data.best : [],
        charStats: data.charStats && typeof data.charStats === 'object' ? data.charStats : {},
      };
    } catch {
      return emptyData();
    }
  }

  function save(data) {
    try {
      backend?.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // プライベートブラウズなどで保存できなくても、遊ぶことはできる。
    }
  }

  return {
    load,

    // 速い順に上位だけ残す。今回の記録の順位（0始まり）を返し、圏外なら -1。
    addBest(record) {
      const data = load();
      const best = [...data.best, record].sort((a, b) => a.timeMs - b.timeMs).slice(0, BEST_LIMIT);
      save({ ...data, best });
      return best.indexOf(record);
    },

    mergeCharStats(delta) {
      const data = load();
      const charStats = { ...data.charStats };
      for (const [ch, stat] of Object.entries(delta)) {
        const prev = charStats[ch] ?? { seen: 0, miss: 0 };
        charStats[ch] = { seen: (prev.seen ?? 0) + stat.seen, miss: (prev.miss ?? 0) + stat.miss };
      }
      save({ ...data, charStats });
      return charStats;
    },

    clearCharStats() {
      save({ ...load(), charStats: {} });
    },
  };
}
