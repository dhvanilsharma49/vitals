// Daily goals. Defaults come from config.js; your saved goals replace them
// (in Supabase when signed in, so every device shares them; in this browser in demo mode).
import { STEP_GOAL, ACTIVE_KCAL_GOAL, ACTIVE_MIN_GOAL } from './config.js';

export const G = { steps: STEP_GOAL, kcal: ACTIVE_KCAL_GOAL, activeMin: ACTIVE_MIN_GOAL, sleepHours: 8, maxHr: 0 };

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
}
export const loadLocal = () => { try { apply(JSON.parse(localStorage.getItem('goals') || '{}')); } catch {} };
export const saveLocal = () => localStorage.setItem('goals', JSON.stringify(G));
