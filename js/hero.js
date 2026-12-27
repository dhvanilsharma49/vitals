// Puts a headline on the page.
import { now } from './periods.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const sentence = ({ lead, accent }) => `${esc(lead)}${accent ? ` <span class="hl">${esc(accent)}</span>` : ''}`;
export const factsHtml = (list = []) => list.map(f => `<span>${esc(f)}</span>`).join('');
export const heroHtml = (h, date) => `<header class="hero span-12">${date ? `<p class="hero-date">${esc(date)}</p>` : ''}
  <h2>${sentence(h)}</h2><p class="hero-facts">${factsHtml(h.facts)}</p></header>`;
export const todayLabel = () => now().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
