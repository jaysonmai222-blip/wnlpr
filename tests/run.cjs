// Runs the test files, several at a time, and prints one line for each and all that a failed one said.
//
//   node tests/run.cjs                  every file
//   node tests/run.cjs journal trades   these
//   node tests/run.cjs --changed        those that belong to what differs from main, committed or not
//   node tests/run.cjs --changed=HEAD   ... from another commit
//   node tests/run.cjs --share=1/2      the first half of them, for two computers; accounts is in no share

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// Which files belong to which test: the beginnings of their paths. The longest tests come first, so that
// none is left running alone at the end. A changed file that is named nowhere here belongs to every test.
const BELONGS = {
  journal: ['js/sections/journal', 'js/data/', 'css/journal.css', 'css/page.css'],
  accounts: ['js/account/', 'js/data/', 'js/vendor/', 'supabase/', 'tests/supabase.sh', 'css/account.css'],
  entrance: ['js/entrance/', 'js/app/dashboard.js', 'js/app/marks.js', 'css/descent.css', 'css/dashboard.css'],
  navigation: ['js/app/zoom.js', 'js/app/dashboard.js', 'js/entrance/motion.js', 'css/dashboard.css'],
  gate: ['js/account/', 'js/sections/'],
  platform: ['fonts/', 'privacy.html'],
  expenses: ['js/sections/expenses', 'js/sections/refinement.js', 'js/data/', 'css/expenses.css', 'css/refinement.css'],
  trades: ['js/sections/journal/', 'js/data/', 'css/trades.css'],
  ui: ['css/print.css'],
  status: ['js/account/', 'js/data/', 'css/account.css'],
  search: ['js/sections/journal', 'js/sections/backtest.js', 'js/data/', 'css/journal.css'],
  calendar: ['js/sections/calendar.js', 'js/data/', 'css/calendar.css'],
  copy: ['js/account/copy.js', 'js/files/', 'js/data/', 'css/copy.css'],
  backtest: ['js/sections/backtest.js', 'js/sections/journal', 'js/files/', 'js/data/', 'css/journal.css'],
  data: ['js/data/'],
  performance: ['js/sections/expenses/', 'js/data/', 'css/performance.css'],
  autosave: ['js/sections/journal/autosave.js', 'js/data/drafts.js'],
};
const NONE = ['docs/', 'tools/', 'README.md', 'CLAUDE.md', 'start-aevum.bat', '.vercelignore', 'tests/README.md']; // belong to no test
const ANY = ['platform', 'ui']; // these belong to every script and style
const LANES = { journal: 2, accounts: 2 }; // tests at a time within one file, where it would be the last to end

const names = fs.readdirSync(__dirname).filter((file) => file.endsWith('.test.cjs')).map((file) => file.slice(0, -9));
const place = (name) => (name in BELONGS ? Object.keys(BELONGS).indexOf(name) : -1);
names.sort((a, b) => place(a) - place(b));

function changed(since) {
  const git = (...given) => execFileSync('git', given, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const [from] = git('merge-base', 'HEAD', since);
  const files = [...git('diff', '--name-only', '--no-renames', from), ...git('ls-files', '--others', '--exclude-standard')];
  const isOne = (file, starts) => starts.some((start) => file.startsWith(start));
  const wanted = new Set();
  for (const file of files) {
    const own = /^tests\/(\w+)\.test\.cjs$/.exec(file)?.[1];
    if (own) wanted.add(own);
    else if (!isOne(file, NONE)) {
      const some = names.filter((name) => isOne(file, BELONGS[name] ?? []));
      for (const name of some.length ? [...some, ...ANY] : names) wanted.add(name);
    }
  }
  return names.filter((name) => wanted.has(name) || !(name in BELONGS));
}

function choose(given) {
  let chosen = names;
  const words = given.filter((each) => !each.startsWith('--'));
  const odd = [...words.filter((word) => !names.includes(word)), ...given.filter((each) => /^--(?!changed(=.+)?$|share=\d+\/\d+$)/.test(each))];
  if (odd.length) throw new Error(`There is no ${odd.join(', ')} here. There are: ${names.join(', ')}`);
  if (words.length) chosen = names.filter((name) => words.includes(name));
  const since = given.find((each) => each.startsWith('--changed'));
  if (since) {
    const some = changed(since.split('=')[1] ?? 'main');
    chosen = chosen.filter((name) => some.includes(name));
  }
  const share = /^--share=(\d+)\/(\d+)$/.exec(given.find((each) => each.startsWith('--share')) ?? '');
  if (share) {
    const [part, of] = share.slice(1).map(Number);
    if (part < 1 || part > of) throw new Error(`There is no share ${part} of ${of}`);
    chosen = chosen.filter((name) => name !== 'accounts').filter((name, i) => i % of === part - 1);
  }
  return chosen;
}

/** One file in a process of its own, with so many of its tests at a time. Gives how it ended, and prints that. */
function run(name, lanes) {
  const start = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, `${name}.test.cjs`)], { env: { ...process.env, LANES: lanes } });
    let said = '';
    child.stdout.on('data', (text) => { said += text; });
    child.stderr.on('data', (text) => { said += text; });
    child.on('close', (code) => {
      const seconds = `${Math.round((Date.now() - start) / 1000)} s`;
      const passed = said.match(/^ok {2}/gm)?.length ?? 0;
      const how = code !== 0 ? 'FAIL' : /^skipped/m.test(said) ? 'skipped' : 'ok';
      console.log(`${how.padEnd(8)}${name.padEnd(13)}${how === 'skipped' ? said.trim() : `${String(passed).padStart(3)} passed, ${seconds}`}`);
      if (how === 'FAIL') console.log(said.replace(/^/gm, '        '));
      resolve({ name, how, passed });
    });
  });
}

(async () => {
  const queue = choose(process.argv.slice(2));
  if (!queue.length) {
    console.log('Nothing that changed belongs to a test.');
    return;
  }
  const start = Date.now();
  const ends = [];
  const room = Math.max(1, os.availableParallelism() - 1);
  const lanes = (name) => Math.max(LANES[name] ?? 1, Math.floor(room / queue.length)); // all of it for one alone
  // accounts mostly waits for the database, so it is not counted among those that share the processors.
  const next = async (name) => ends.push(await run(name, lanes(name)));
  const beside = queue.includes('accounts') ? [next('accounts')] : [];
  const rest = queue.filter((name) => name !== 'accounts');
  await Promise.all([...beside,
    ...Array.from({ length: room }, async () => {
      while (rest.length) await next(rest.shift());
    })]);
  const of = (how) => ends.filter((end) => end.how === how).map(({ name }) => name);
  console.log(`\n${ends.reduce((sum, { passed }) => sum + passed, 0)} tests passed in ${of('ok').length} of ${ends.length} files, ${Math.round((Date.now() - start) / 1000)} s`);
  if (of('FAIL').length) console.log(`FAILED: ${of('FAIL').join(', ')}`);
  if (of('skipped').length) console.log(`NOT RUN: ${of('skipped').join(', ')}. Nothing is known about it.`);
  process.exitCode = of('FAIL').length ? 1 : 0;
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
