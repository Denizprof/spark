// Finds installed apps by what you type: "chr" -> Google Chrome, "vsc" -> Visual Studio Code.

// A match this good is opened by Enter; weaker ones are only suggested.
export const SURE = 60;

const fold = (s) => String(s).toLowerCase().replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
const wordsOf = (s) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function scoreApp(name, query) {
  const n = fold(name);
  const q = fold(query);
  if (q.length < 2) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 90;
  const words = wordsOf(n);
  const typed = wordsOf(q);
  if (typed.length && typed.every((t) => words.some((w) => w.startsWith(t)))) return 75;
  if (words.length > 1 && words.map((w) => w[0]).join('').startsWith(q)) return SURE;
  return q.length > 2 && n.includes(q) ? 45 : 0;
}

// Best first; the shorter name wins a tie ("Excel" before "Excel Viewer").
export function findApps(apps, query, limit = 4) {
  return apps
    .map((app) => ({ app, score: scoreApp(app.name, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.app.name.length - b.app.name.length || a.app.name.localeCompare(b.app.name))
    .slice(0, limit);
}
