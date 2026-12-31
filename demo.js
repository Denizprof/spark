// Runs Spark's real engine (engine.js, copied from the app) with a pretend computer behind it.
import { createEngine } from './engine.js';

const APPS = ['Visual Studio Code', 'Visual Studio Installer', 'Google Chrome', 'Firefox', 'Paint', 'File Explorer', 'Calculator', 'Spotify', 'Word', 'Terminal'].map((name) => ({ name, id: name }));
const files = new Map();
const needsApp = async () => { throw new Error('this one needs the real app'); };
const $ = (id) => document.getElementById(id);
const show = (text) => { $('output').textContent = text ?? ''; $('output').hidden = !text; };

const engine = createEngine({
  platform: 'test',
  getConfig: () => ({ aliases: { github: 'https://github.com', mail: 'https://mail.google.com' } }),
  openUrl: async () => true,
  openTarget: async () => false,
  apps: { list: async () => APPS, launch: async () => true },
  openFolder: needsApp,
  files: {
    read: async (name) => files.get(name) ?? '',
    write: async (name, text) => void files.set(name, text),
    append: async (name, text) => void files.set(name, (files.get(name) ?? '') + text),
  },
  clipboard: { read: needsApp, write: needsApp },
  clipHistory: needsApp,
  http: needsApp,
  sys: { info: needsApp, localIp: needsApp, apps: needsApp, lock: needsApp },
  post: show,
  alert: show,
  alertLater: async (ms, text) => { setTimeout(() => show(text), ms); },
  after: (ms, fn) => setTimeout(fn, ms),
  quit: () => show('You can close the tab instead.'),
  openSettings: () => show('Settings opens in the real app.'),
  reload: async () => 'Reloaded',
  importModule: needsApp,
});
engine.command('shout', { help: 'shout <text> - make it loud' }, (text) => `${text.toUpperCase()}!`);
await engine.refreshApps();

const input = $('input');
const list = $('suggestions');
let items = [];
let active = -1;

function suggest() {
  const s = engine.suggest(input.value);
  items = s.items;
  active = -1;
  $('preview').textContent = s.preview ?? '';
  draw();
}

function draw() {
  list.replaceChildren(...items.map((item, i) => {
    const li = document.createElement('li');
    const name = document.createElement('b');
    const help = document.createElement('span');
    name.textContent = item.name;
    help.textContent = item.help;
    li.className = i === active ? 'active' : '';
    li.append(name, help);
    li.addEventListener('click', () => pick(item));
    return li;
  }));
  list.hidden = items.length === 0;
}

function pick(item) {
  if (item.kind !== 'command') return finish(engine.openItem(item));
  input.value = `${item.name} `;
  input.focus();
  suggest();
}

async function finish(pending) {
  const { text } = await pending;
  items = [];
  draw();
  show(text ?? 'Done.');
}

const run = (line) => { input.value = line; suggest(); return finish(engine.execute(line)); };

input.addEventListener('input', () => { show(''); suggest(); });
input.addEventListener('keydown', (e) => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + items.length) % items.length;
    draw();
  } else if (e.key === 'Enter' && input.value.trim()) {
    if (active >= 0) pick(items[active]); else run(input.value);
  } else if (e.key === 'Escape') { input.value = ''; show(''); suggest(); }
});
$('tries').addEventListener('click', (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  if (e.target.textContent !== 'vis') return void run(e.target.textContent);
  input.value = 'vis';
  show('');
  input.focus();
  suggest();
});
$('shout').addEventListener('click', () => { $('bar').scrollIntoView({ block: 'center' }); run('shout hello'); });

const builtIn = [...engine.commands.values()].filter((c) => c.name !== 'shout').sort((a, b) => a.name.localeCompare(b.name));
$('count').textContent = builtIn.length;
const rows = builtIn.map((c) => {
  const li = document.createElement('li');
  const button = document.createElement('button');
  const name = document.createElement('b');
  name.textContent = c.name;
  button.append(name, c.help);
  button.addEventListener('click', () => { $('bar').scrollIntoView({ block: 'center' }); input.value = `${c.name} `; show(''); input.focus({ preventScroll: true }); suggest(); });
  li.append(button);
  return { li, text: `${c.name} ${c.aliases.join(' ')} ${c.help}`.toLowerCase() };
});
$('list').append(...rows.map((r) => r.li));
$('filter').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  rows.forEach((r) => { r.li.hidden = !r.text.includes(q); });
  $('none').hidden = rows.some((r) => !r.li.hidden);
});
