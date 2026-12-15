// Daily goals. Defaults come from config.js; your saved goals replace them
// (in Supabase when signed in, so every device shares them; in this browser in demo mode).
import { STEP_GOAL, ACTIVE_KCAL_GOAL, ACTIVE_MIN_GOAL } from './config.js';

export const G = { steps: STEP_GOAL, kcal: ACTIVE_KCAL_GOAL, activeMin: ACTIVE_MIN_GOAL, sleepHours: 8, maxHr: 0, kcalAuto: true };

// Active calories: unless you pick a number yourself, the goal follows your own recent normal, so it suits your device
// (watches count calories differently) and improves as more days arrive. Median of your last 28 full days + 10%.
export const AUTO_KCAL = { days: 28, minDays: 14, margin: 1.1 };

export const LIMITS = {
  steps: { min: 1000, max: 50000, step: 500, label: 'Steps', unit: 'steps a day' },
  kcal: { min: 50, max: 3000, step: 10, label: 'Active calories', unit: 'kcal a day' },
  activeMin: { min: 5, max: 300, step: 5, label: 'Active minutes', unit: 'min a day' },
  sleepHours: { min: 4, max: 12, step: 0.25, label: 'Sleep', unit: 'hours a night' },
  maxHr: { min: 0, max: 230, step: 1, label: 'Max heart rate', unit: 'bpm · 0 = learn it from your data' },
};

export function apply(saved) {
  for (const k of Object.keys(LIMITS)) {
    const v = Number(saved?.[k]);
    if (Number.isFinite(v) && v >= LIMITS[k].min && v <= LIMITS[k].max) G[k] = v;
  }
  // Older saves have no flag: a calorie goal that is still the stock default counts as "never chose one".
  if (saved && 'kcalAuto' in saved) G.kcalAuto = !!saved.kcalAuto;
  else if (saved && Number.isFinite(Number(saved.kcal)) && Number(saved.kcal) !== ACTIVE_KCAL_GOAL) G.kcalAuto = false;
}

/** Your usual active calories: median of the last `days` full days (today is still in progress), plus a margin. Null until there are enough days. */
export function autoKcal(days, today) {
  const vals = days.filter(d => d.date < today && d.active_kcal > 0).slice(-AUTO_KCAL.days).map(d => d.active_kcal).sort((a, b) => a - b);
  if (vals.length < AUTO_KCAL.minDays) return null;
  const mid = vals.length >> 1, med = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  return Math.min(LIMITS.kcal.max, Math.max(LIMITS.kcal.min, Math.round(med * AUTO_KCAL.margin / 10) * 10));
}

/** Re-derive the calorie goal from your data when it is on auto. Returns true if the goal changed. */
export function refreshAuto(days, today) {
  if (!G.kcalAuto) return false;
  const next = autoKcal(days, today) ?? ACTIVE_KCAL_GOAL;
  const changed = next !== G.kcal; G.kcal = next; return changed;
}
export const loadLocal = () => { try { apply(JSON.parse(localStorage.getItem('goals') || '{}')); } catch {} };
export const saveLocal = () => localStorage.setItem('goals', JSON.stringify(G));
