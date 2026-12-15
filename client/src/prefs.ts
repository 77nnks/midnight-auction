// 設定(localStorage の ma.settings)
export type Quality = "high" | "low";

const KEY = "ma.settings";

interface Settings {
  quality: Quality;
}

function load(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { quality: s.quality === "low" ? "low" : "high" };
  } catch {
    return { quality: "high" };
  }
}

export function getQuality(): Quality {
  return load().quality;
}

export function setQuality(q: Quality) {
  localStorage.setItem(KEY, JSON.stringify({ ...load(), quality: q }));
}
