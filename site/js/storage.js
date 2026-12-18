// 記録と音の設定を localStorage に保存する。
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
  return { best: [], charStats: {}, sound: true, music: true, wallStreak: 0 };
}

// 名言の壁の記録だけを残す（以前のタイムアタックの記録は比べられないので読まない）。
function isWallRecord(record) {
  return Number.isFinite(record?.defeated) && Number.isFinite(record?.timeMs);
}

// たくさん倒した順。同じ数なら速い順。
export function compareBest(a, b) {
  return b.defeated - a.defeated || a.timeMs - b.timeMs;
}

export function createStore(backend = browserStorage()) {
  function load() {
    try {
      const data = JSON.parse(backend?.getItem(STORAGE_KEY) ?? 'null');
      if (!data || typeof data !== 'object') return emptyData();
      const sound = data.sound !== false;
      const result = {
        best: Array.isArray(data.best) ? data.best.filter(isWallRecord) : [],
        charStats: data.charStats && typeof data.charStats === 'object' ? data.charStats : {},
        sound,
        // 以前から消音していた端末では BGM もオフにする。
        music: typeof data.music === 'boolean' ? data.music : sound,
        wallStreak: Number.isSafeInteger(data.wallStreak) && data.wallStreak > 0 ? data.wallStreak : 0,
      };
      const daily = data.daily;
      if (Number.isInteger(daily?.day) && Number.isInteger(daily.stars) && daily.stars >= 0 && daily.stars <= 3) {
        result.daily = daily;
      }
      return result;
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

    saveDaily(day, stars) {
      const data = load();
      if (data.daily?.day === day && data.daily.stars >= stars) return;
      save({ ...data, daily: { day, stars } });
    },

    // 上位だけ残す。今回の記録の順位（0始まり）を返し、圏外なら -1。
    addBest(record) {
      const data = load();
      const best = [...data.best, record].sort(compareBest).slice(0, BEST_LIMIT);
      save({ ...data, best });
      return best.indexOf(record);
    },

    saveWallStreak(count) {
      const data = load();
      if (count <= data.wallStreak) return false;
      save({ ...data, wallStreak: count });
      return true;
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

    setSound(on) {
      save({ ...load(), sound: on });
    },

    setMusic(on) {
      save({ ...load(), music: on });
    },
  };
}
