// Whether everything is where docs/MAP.md says and the files hang together: node tools/check-structure.cjs
// Fails for an import that leads nowhere or round in a circle, for the data layer leaning on the pages or
// the account, for a script or stylesheet that nobody uses, and for names in the documents that do not exist.
const fs = require('node:fs');
const path = require('node:path').posix;

const ROOT = path.join(__dirname.replaceAll('\\', '/'), '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const exists = (name) => fs.existsSync(path.join(ROOT, name));
const list = (folder) => fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
  const name = path.join(folder, entry.name);
  return entry.isDirectory() ? list(name) : [name];
});

const wrong = [];
const scripts = list('js').filter((name) => name.endsWith('.js'));
const own = scripts.filter((name) => !name.startsWith('js/vendor/'));
const code = new Map(own.map((name) => [name, read(name)]));
const pages = ['index.html', 'privacy.html', '404.html'].map(read).join('\n');

// ---------- Imports ----------

/** What a file asks for: at once (`import … from`) and later (`import(…)`), as paths from the root. */
function importsOf(name) {
  const asked = [];
  const text = code.get(name) ?? '';
  const add = (from, later) => {
    const wanted = path.join(path.dirname(name), from);
    if (!wanted.includes('*')) {
      if (!exists(wanted)) wrong.push(`${name} imports ${from}, which is not there`);
      asked.push({ to: wanted, later });
      return;
    }
    // A name that is filled in, as in import(`../sections/${name}.js`): all the files it may mean.
    const shape = new RegExp(`^${wanted.split('*').map((part) => part.replace(/[.+?^$()[\]{}|\\]/g, '\\$&')).join('[^/]*')}$`);
    const found = scripts.filter((file) => shape.test(file));
    if (!found.length) wrong.push(`${name} imports ${from}, which fits no file`);
    asked.push(...found.map((to) => ({ to, later })));
  };
  for (const [, from] of text.matchAll(/^(?:import|export)\s(?:[^;'"]*?from\s*)?['"]([^'"]+)['"]/gm)) add(from, false);
  for (const [, from] of text.matchAll(/\bimport\(\s*'([^']+)'/g)) add(from, true);
  // `?again=1` after the name only makes the browser ask anew.
  for (const [, from] of text.matchAll(/\bimport\(\s*`((?:\$\{(?:[^`}]|`[^`]*`)*\}|[^`$])+)`/g)) {
    add(from.replace(/\.js\$\{.*$/, '.js').replace(/\$\{[^}]*\}/g, '*'), true);
  }
  return asked;
}
const graph = new Map(own.map((name) => [name, importsOf(name)]));

// Only what is fetched at once can go round in a circle; what is fetched on a press may lead back.
const done = new Set();
function walk(name, way) {
  if (way.includes(name)) {
    wrong.push(`in a circle: ${[...way.slice(way.indexOf(name)), name].join(' -> ')}`);
    return;
  }
  if (done.has(name)) return;
  for (const { to, later } of graph.get(name) ?? []) if (!later) walk(to, [...way, name]);
  done.add(name);
}
own.forEach((name) => walk(name, []));

// The data layer stands by itself, and the small shared parts know nothing of the sections.
const MAY_USE = { 'js/data/': ['js/data/', 'js/files/', 'js/config.js'], 'js/files/': ['js/files/'], 'js/entrance/': ['js/entrance/'] };
for (const [folder, allowed] of Object.entries(MAY_USE)) {
  for (const [name, asked] of graph) {
    if (!name.startsWith(folder)) continue;
    for (const { to } of asked) {
      if (!allowed.some((start) => to.startsWith(start))) wrong.push(`${name} imports ${to}; ${folder} may use only ${allowed.join(', ')}`);
    }
  }
}

// ---------- Files nobody uses ----------

const used = new Set([...graph.values()].flat().map(({ to }) => to));
for (const name of scripts) {
  if (!used.has(name) && !pages.includes(`<script type="module" src="${name}"`)) wrong.push(`${name} is imported by nobody`);
}
for (const name of list('css')) {
  const word = `'${path.basename(name, '.css')}'`; // as it is given to useStyles()
  if (!pages.includes(`href="${name}"`) && ![...code.values()].some((text) => text.includes('useStyles') && text.includes(word))) {
    wrong.push(`${name} is loaded by nobody`);
  }
}

// ---------- The documents ----------

const everything = [...code.values()].join('\n');
const documents = ['README.md', 'CLAUDE.md', 'supabase/README.md', ...list('docs')].filter((name) => name.endsWith('.md'));
for (const name of documents) {
  const text = read(name);
  for (const [, to] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:|#)/.test(to)) continue;
    if (!exists(path.join(path.dirname(name), to.split('#')[0]))) wrong.push(`${name} links to ${to}, which is not there`);
  }
  for (const [, words] of text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/`([^`\n]+)`/g)) {
    for (const [file] of words.matchAll(/(?<![\w./#-])(?:js|css|docs|tests|tools|supabase|fonts)\/[\w./-]*/g)) {
      if (!exists(file)) wrong.push(`${name} names ${file}, which is not there`);
    }
    // In the map every function must be one, so that nobody looks for a helper that is gone.
    const [, helper] = /^(?:\w+\.)*(\w+)\(/.exec(words) ?? [];
    if (name === 'docs/MAP.md' && helper && !new RegExp(`\\b${helper}\\b`).test(everything)) {
      wrong.push(`${name} names ${helper}(), which is nowhere in js/`);
    }
  }
}

// In the table of what to change, the last column names the tests without their ending.
for (const line of read('docs/MAP.md').split('## To change something')[1].split('\n## ')[0].split('\n')) {
  const [, tests] = /^\|.*\|\s*([a-z, ]+)\s*\|$/.exec(line) ?? [];
  for (const name of tests?.split(',') ?? []) {
    if (!exists(`tests/${name.trim()}.test.cjs`)) wrong.push(`docs/MAP.md names the test ${name.trim()}, which is not there`);
  }
}

// Comments name files by their whole path; those move too.
for (const name of [...own, ...list('css'), ...list('supabase').filter((file) => file.endsWith('.sql')), 'styles.css', 'index.html']) {
  for (const [file] of read(name).matchAll(/(?<![\w./-])(?:js|css|docs|tests|supabase)\/[\w./-]+\.(?:js|css|md|cjs|sh|sql)\b/g)) {
    if (!exists(file)) wrong.push(`${name} names ${file}, which is not there`);
  }
}

if (wrong.length) {
  console.error(wrong.join('\n'));
  process.exit(1);
}
console.log(`In order: ${own.length} scripts, ${documents.length} documents.`);
