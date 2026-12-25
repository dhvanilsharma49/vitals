// The big two-tone sentence at the top of every tab, and the words that go in it. Only restates numbers the page already has.
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const n = (v) => Math.round(v).toLocaleString();
const hm = (min) => `${Math.floor(Math.round(min) / 60)}h ${String(Math.round(min) % 60).padStart(2, '0')}m`;
const facts = (...a) => a.filter(Boolean);
const WHEN = { week: 'week', month: 'month', year: 'year' };

export function split(sentence) {
  const i = sentence.indexOf(': ');
  return i < 0 ? { lead: sentence, accent: '' } : { lead: `${sentence.slice(0, i)}.`, accent: cap(sentence.slice(i + 2)) };
}

export function overview({ readiness, sleepMin, hrv, hrvBase, rhr }) {
  const lead = readiness == null ? 'No readiness score for this day.'
    : readiness >= 67 ? 'Recovery looks strong.' : readiness >= 34 ? 'Recovery is steady.' : 'Recovery is low.';
  return { lead, accent: readiness == null ? '' : `Readiness is ${readiness}.`, facts: facts(
    hrv && (hrvBase ? `HRV ${hrv} ms against a ${Math.round(hrvBase)} ms average` : `HRV ${hrv} ms`),
    sleepMin && `Slept ${hm(sleepMin)}`, rhr && `Resting HR ${rhr} bpm`) };
}

export function activityDay({ steps, goal, today, kcal, activeMin }) {
  if (steps == null) return { lead: 'No step data for this day.', accent: '', facts: [] };
  return { lead: `${n(steps)} steps${today ? ' so far today' : ''}.`, accent: `${Math.round(steps / goal * 100)}% of your ${n(goal)} goal.`,
    facts: facts(kcal != null && `${n(kcal)} active kcal`, activeMin != null && `${n(activeMin)} active min`) };
}
export function activityRange({ period, avg, goalDays, days, total }) {
  if (avg == null) return { lead: `No step data for this ${WHEN[period]}.`, accent: '', facts: [] };
  return { lead: `${n(avg)} steps a day on average.`, accent: `Goal reached on ${goalDays} of ${days} days.`, facts: [`${n(total)} steps in total`] };
}

export function sleepDay({ sleepMin, score, word, bed, wake }) {
  if (!sleepMin) return { lead: 'No sleep recorded for this night.', accent: '', facts: [] };
  return { lead: `${hm(sleepMin)} asleep.`, accent: score == null ? '' : `Sleep score ${score}, ${word.toLowerCase()}.`, facts: facts(bed && `Bed ${bed}`, wake && `Up ${wake}`) };
}
export function sleepRange({ period, avgMin, score }) {
  if (avgMin == null) return { lead: `No sleep recorded this ${WHEN[period]}.`, accent: '', facts: [] };
  return { lead: `${hm(avgMin)} asleep a night on average.`, accent: score == null ? '' : `Sleep score ${Math.round(score)}.`, facts: [] };
}

export function heart({ period, rhr, hrv }) {
  const avg = period !== 'day';
  const a = rhr == null ? null : `Resting heart rate ${avg ? 'averaged' : 'is'} ${Math.round(rhr)}.`;
  const b = hrv == null ? null : `HRV ${avg ? 'averaged' : 'is'} ${Math.round(hrv)} ms.`;
  if (!a && !b) return { lead: `No heart readings for this ${WHEN[period] || 'day'}.`, accent: '', facts: [] };
  return { lead: a || b, accent: a && b ? b : '', facts: [] };
}

export function recoveryDay({ readiness, word }) {
  return readiness == null ? { lead: 'Not enough data to score this day.', accent: '', facts: [] }
    : { lead: `${word}.`, accent: `Readiness is ${readiness}.`, facts: [] };
}
export function recoveryRange({ period, avg, primed, scored }) {
  if (avg == null) return { lead: `No readiness scores this ${WHEN[period]}.`, accent: '', facts: [] };
  return { lead: `Readiness averaged ${Math.round(avg)}.`, accent: `${primed} of ${scored} days were primed.`, facts: [] };
}
