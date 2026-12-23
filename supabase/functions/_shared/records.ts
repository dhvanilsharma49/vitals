// Turns Google Health API data points into rows for public.health_records. No imports, so it can be tested anywhere.
export type Rec = { kind: string; id: string; ts: string; end_ts: string | null; data: Record<string, unknown> };
type Reader = {
  type: string; field: string; scope: string;
  /** Filters to try in order; the next is used only if Google rejects one (400). '' means no filter. Dates are YYYY-MM-DD, instants ISO. */
  filters: (r: { from: string; to: string; start: string; end: string }) => string[];
  parse: (v: any, startOfDay: (d: string) => string) => { ts: string; end_ts?: string | null; data: Record<string, unknown> } | null;
};
const S = 'https://www.googleapis.com/auth/googlehealth.';
const METRICS = S + 'health_metrics_and_measurements.readonly', ACTIVITY = S + 'activity_and_fitness.readonly';
const NUTRITION = S + 'nutrition.readonly', ECG = S + 'ecg.readonly', IRN = S + 'irn.readonly';

const num = (v: unknown, p = 2): number | null => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? Math.round(n * 10 ** p) / 10 ** p : null; };
const secs = (d: unknown) => (typeof d === 'string' && /^[\d.]+s$/.test(d) ? Math.round(parseFloat(d)) : null);
const day = (d: any) => (d?.year && d?.month && d?.day ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : null);
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
const short = (v: unknown, n = 120) => (typeof v === 'string' && v ? v.slice(0, n) : null);

const daily = (f: string) => (r: any) => [`${f}.date >= "${r.from}" AND ${f}.date < "${r.to}"`];
const sample = (f: string) => (r: any) => [`${f}.sample_time.physical_time >= "${r.start}" AND ${f}.sample_time.physical_time < "${r.end}"`];
const session = (f: string) => (r: any) => [`${f}.interval.civil_start_time >= "${r.from}" AND ${f}.interval.civil_start_time < "${r.to}"`, `${f}.interval.start_time >= "${r.start}"`, ''];

const dailyParse = (map: (v: any) => Record<string, unknown>) => (v: any, startOfDay: (d: string) => string) => {
  const d = day(v.date); return d ? { ts: startOfDay(d), data: { date: d, ...map(v) } } : null;
};
const sampleParse = (map: (v: any) => Record<string, unknown>) => (v: any) => (v.sampleTime?.physicalTime ? { ts: v.sampleTime.physicalTime, data: map(v) } : null);
const sessionParse = (map: (v: any) => Record<string, unknown>) => (v: any) => (v.interval?.startTime ? { ts: v.interval.startTime, end_ts: v.interval.endTime ?? null, data: map(v) } : null);

export const RECORDS: Record<string, Reader> = {
  // Workout summaries only. GPS routes need a separate location permission that Vitals never asks for.
  workout: { type: 'exercise', field: 'exercise', scope: ACTIVITY, filters: r => session('exercise')(r).slice(0, 1), parse: sessionParse(v => { const m = v.metricsSummary ?? {}; const mm = num(m.distanceMillimeters, 0); return {
    type: v.exerciseType ?? null, name: short(v.displayName), active_sec: secs(v.activeDuration), kcal: num(m.caloriesKcal, 0), distance_m: mm == null ? null : Math.round(mm / 1000), steps: num(m.steps, 0), avg_hr: num(m.averageHeartRateBeatsPerMinute, 0) }; }) },
  meal: { type: 'nutrition-log', field: 'nutritionLog', scope: NUTRITION, filters: session('nutrition_log'), parse: sessionParse(v => {
    const nutrients: Record<string, number> = {};
    for (const n of v.nutrients ?? []) { const g = num(n.quantity?.grams, 6); if (n.nutrient && g != null) nutrients[String(n.nutrient).toLowerCase()] = g; }
    return { meal: v.mealType ?? null, food: short(v.foodDisplayName), kcal: num(v.energy?.kcal, 0), carbs_g: num(v.totalCarbohydrate?.grams, 1), fat_g: num(v.totalFat?.grams, 1), protein_g: num(nutrients.protein, 1), nutrients_g: nutrients }; }) },
  drink: { type: 'hydration-log', field: 'hydrationLog', scope: NUTRITION, filters: session('hydration_log'), parse: sessionParse(v => ({ ml: num(v.amountConsumed?.milliliters, 0) })) },
  // Result and average only: the raw ECG waveform is never stored.
  ecg: { type: 'electrocardiogram', field: 'electrocardiogram', scope: ECG, filters: r => [`electrocardiogram.interval.start_time >= "${r.start}"`], parse: sessionParse(v => ({ result: v.resultClassification ?? null, avg_hr: num(v.beatsPerMinuteAvg, 0) })) },
  rhythm_alert: { type: 'irregular-rhythm-notification', field: 'irregularRhythmNotification', scope: IRN, filters: r => [`irregular_rhythm_notification.interval.start_time >= "${r.start}"`, ''], parse: sessionParse(v => ({ windows: (v.alertWindows ?? []).length, positive_windows: (v.alertWindows ?? []).filter((w: any) => w.positive).length })) },
  spo2: { type: 'daily-oxygen-saturation', field: 'dailyOxygenSaturation', scope: METRICS, filters: daily('daily_oxygen_saturation'), parse: dailyParse(v => ({ avg_pct: num(v.averagePercentage, 1), low_pct: num(v.lowerBoundPercentage, 1), high_pct: num(v.upperBoundPercentage, 1) })) },
  breathing_rate: { type: 'daily-respiratory-rate', field: 'dailyRespiratoryRate', scope: METRICS, filters: daily('daily_respiratory_rate'), parse: dailyParse(v => ({ per_min: num(v.breathsPerMinute, 1) })) },
  skin_temp: { type: 'daily-sleep-temperature-derivations', field: 'dailySleepTemperatureDerivations', scope: METRICS, filters: daily('daily_sleep_temperature_derivations'), parse: dailyParse(v => ({ nightly_c: num(v.nightlyTemperatureCelsius), baseline_c: num(v.baselineTemperatureCelsius) })) },
  vo2_max: { type: 'daily-vo2-max', field: 'dailyVo2Max', scope: ACTIVITY, filters: daily('daily_vo2_max'), parse: dailyParse(v => ({ vo2_max: num(v.vo2Max, 1), level: v.cardioFitnessLevel ?? null })) },
  weight: { type: 'weight', field: 'weight', scope: METRICS, filters: sample('weight'), parse: sampleParse(v => { const g = num(v.weightGrams, 0); return { kg: g == null ? null : num(g / 1000, 1) }; }) },
  body_fat: { type: 'body-fat', field: 'bodyFat', scope: METRICS, filters: sample('body_fat'), parse: sampleParse(v => ({ pct: num(v.percentage, 1) })) },
  blood_glucose: { type: 'blood-glucose', field: 'bloodGlucose', scope: METRICS, filters: sample('blood_glucose'), parse: sampleParse(v => ({ mg_dl: num(v.bloodGlucoseMilligramsPerDeciliter, 0), timing: v.measurementTiming ?? null })) },
  body_temp: { type: 'core-body-temperature', field: 'coreBodyTemperature', scope: METRICS, filters: sample('core_body_temperature'), parse: sampleParse(v => ({ celsius: num(v.temperatureCelsius, 1) })) },
};
export const RECORD_SCOPES = [NUTRITION, ECG, IRN];

/** Rows for one kind, limited to [start, end). Points Google sends in an unexpected shape are skipped, not guessed at. */
export function toRecords(kind: string, points: any[], start: string, end: string, startOfDay: (d: string) => string): Rec[] {
  const r = RECORDS[kind], out = new Map<string, Rec>(), a = Date.parse(start), b = Date.parse(end);
  for (const p of points) {
    const v = p?.[r.field]; if (!v) continue;
    const x = r.parse(v, startOfDay); if (!x) continue;
    const t = Date.parse(x.ts); if (!(t >= a && t < b)) continue;
    const id = String(p.name ?? p.dataPointName ?? '').split('/').pop() || new Date(t).toISOString();
    out.set(id, { kind, id, ts: new Date(t).toISOString(), end_ts: x.end_ts ?? null, data: clean(x.data) });
  }
  return [...out.values()];
}
