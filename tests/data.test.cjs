// The records and the rules, in a real browser's IndexedDB: node tests/data.test.cjs

const assert = require('node:assert/strict');
const { at, newContext: context, newPage, run } = require('./helpers/web.cjs');

async function visit(page) {
  await page.goto(at('blank'));
  await page.evaluate(async () => {
    const [store, results, money, dates] = await Promise.all(
      ['store', 'results', 'money', 'dates'].map((name) => import(`/js/data/${name}.js`)),
    );
    Object.assign(window, store, { results, money, dates });
    // What an awaited call was refused with, or null.
    window.refusal = async (call) => {
      try {
        await call();
        return null;
      } catch (error) {
        return { code: error.code, field: error.field, id: error.id, message: error.message, name: error.name };
      }
    };
    window.picture = (type = 'image/png', width = 6, height = 4) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      canvas.getContext('2d').fillRect(0, 0, 3, 3);
      return new Promise((resolve) => { canvas.toBlob(resolve, type); });
    };
  });
  return page;
}

const open = async (options) => visit(await newPage(options));

const tests = {
  async 'a day is what its trades or its own figure say'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const days = [
        [null, []], [35000, []], [-20000, []], [0, []],
        [null, [10000, 5000, -2500]], [99900, [10000]], [null, [5000, -5000, null]],
        [null, [5000, -5000]], [null, [5000, null]], [700, [null]],
      ];
      for (const [i, [pnlCents, trade]] of days.entries()) {
        const { id } = await journals.create({ date: `2026-03-${10 + i}`, pnlCents });
        for (const cents of trade) await trades.create(id, { pnlCents: cents });
      }
      const list = await journals.list();
      return {
        dates: list.map((day) => day.date),
        days: list.reverse().map(({ result: r }) => [r.pnlCents, r.status, r.source, r.tradeCount]),
        counts: list[6].result,
        all: results.summarise(list),
        some: results.summarise(list, '2026-03-11', '2026-03-12'),
        none: results.summarise([]),
        totals: results.totals([{ type: 'expense', amountCents: 500 }, { type: 'income', amountCents: 200 }]),
      };
    });
    assert.deepEqual(got.days, [
      [null, 'unrecorded', null, 0], [35000, 'win', 'manual', 0], [-20000, 'loss', 'manual', 0],
      [0, 'neutral', 'manual', 0], [12500, 'win', 'trades', 3], [10000, 'win', 'trades', 1],
      [null, 'unrecorded', 'trades', 3], [0, 'neutral', 'trades', 2], [5000, 'win', 'trades', 2],
      [700, 'win', 'manual', 1],
    ]);
    assert.equal(got.dates[0], '2026-03-19');
    assert.deepEqual([got.counts.wins, got.counts.losses, got.counts.unrecorded], [1, 1, 1]);
    assert.deepEqual(got.all, {
      pnlCents: 43200, tradeCount: 12, wins: 6, losses: 3, breakeven: 0, winRate: 6 / 9,
      winningDays: 5, losingDays: 1, neutralDays: 2, unrecordedDays: 2, unrecordedTrades: 3,
    });
    assert.equal(got.some.pnlCents, 15000);
    assert.equal(got.none.pnlCents, null);
    assert.equal(got.none.winRate, null);
    assert.deepEqual(got.totals, { spentCents: 500, earnedCents: 200, netCents: -300 });
  },

  async 'trades are grouped by what they say, and nothing is made up for a typed day'() {
    const page = await open();
    const got = await page.evaluate(() => {
      const day = (date, pnlCents, trades = []) => ({ date, trades, result: results.dayResult({ pnlCents }, trades) });
      const days = [ // newest first, as the store gives them
        day('2026-12-06', null, [{ pnlCents: 900, instrument: 'ES' }]), // a Sunday, outside the period
        day('2026-12-03', 50000, [{ pnlCents: 10000, instrument: 'nq', tags: ['OTE'] }, { pnlCents: null, instrument: 'CL' }]),
        day('2026-12-02', -7000),
        day('2026-12-01', 99999, [
          { pnlCents: 20000, r: '2', instrument: 'NQ ', session: 'London', tags: ['OTE', 'SMT'] },
          { pnlCents: -5000, r: '-1', instrument: 'NQ', session: 'london', tags: [] },
          { pnlCents: 0, instrument: '', session: '', tags: ['SMT'] },
        ]),
      ];
      const period = { from: '2026-12-01', to: '2026-12-05' };
      const by = (key) => results.breakdown(days, key, period)
        .map((one) => [one.name, one.tradeCount, one.winRate, one.pnlCents, one.averageR, one.measured]);
      const all = results.performance(days, period);
      return { tag: by('tag'), session: by('session'), instrument: by('instrument'), weekday: by('weekday'),
        none: results.breakdown([], 'tag'), made: all.made, net: all.netCents, nothing: results.performance([]).made };
    });
    assert.deepEqual(got.tag, [['OTE', 2, 1, 30000, 2, 1], ['SMT', 2, 1, 20000, 1, 2], [null, 1, 0, -5000, -1, 1]]);
    assert.deepEqual(got.session, [['London', 2, 0.5, 15000, 0.5, 2], [null, 2, 1, 10000, 0, 1]]);
    assert.deepEqual(got.instrument, [['NQ', 3, 2 / 3, 25000, 0.5, 2], [null, 1, null, 0, 0, 1]]);
    assert.deepEqual(got.weekday, [['Tuesday', 3, 0.5, 15000, 1 / 3, 3], ['Thursday', 1, 1, 10000, null, 0]]);
    assert.deepEqual(got.none, []);
    assert.deepEqual(got.made, { priced: 4, pnlCents: 25000, averageCents: 6250, byHand: { days: 2, cents: 33000 } });
    assert.equal(got.made.pnlCents + got.made.byHand.cents, got.net);
    assert.deepEqual(got.nothing, { priced: 0, pnlCents: null, averageCents: null, byHand: { days: 0, cents: 0 } });
  },

  async 'the largest fall is from a high to a later day'() {
    const page = await open();
    const got = await page.evaluate(() => [[], [5, 5], [-3, -2, 9], [10, -4, 1, -5, 20, -7], [null, 4, null, -4]].map((list) => (
      results.performance(list.map((pnlCents, i) => ({ date: `2026-12-0${i + 1}`, trades: [], result: results.dayResult({ pnlCents }) }))).fall)));
    assert.deepEqual(got, [null, { cents: 0, from: null, to: null }, { cents: 5, from: null, to: '2026-12-02' },
      { cents: 8, from: '2026-12-01', to: '2026-12-04' }, { cents: 4, from: '2026-12-02', to: '2026-12-04' }]);
  },

  async 'records are made, changed, merged and found again after a reload'() {
    const page = await open();
    const id = await page.evaluate(async () => {
      const journal = await journals.create({ date: '2026-12-10' });
      await journals.update(journal.id, { premarket: { bias: 'Up' }, tags: [' AMD ', 'amd', ''], notes: undefined });
      await journals.update(journal.id, { premarket: { levels: '21,000' } });
      const first = await trades.create(journal.id, { instrument: 'NQ', entry: '21,450.25', r: '-1.5', direction: 'long' });
      await trades.create(journal.id, {});
      await trades.update(first.id, { pnlCents: -100 });
      return journal.id;
    });
    await visit(page);
    const got = await page.evaluate(async (key) => ({
      journal: await journals.byDate('2026-12-10'),
      same: (await journals.get(key)).id === key,
      absent: [await journals.get('x'), await journals.get(undefined), await journals.byDate('2020-01-01')],
      trades: await trades.list(key),
    }), id);
    assert.equal(got.same, true);
    assert.deepEqual(got.absent, [null, null, null]);
    assert.deepEqual(got.journal.premarket,
      { bias: 'Up', bullish: '', bearish: '', draw: '', delivery: '', levels: '21,000' });
    assert.deepEqual([got.journal.tags, got.journal.pnlCents, got.journal.notes], [['AMD'], null, '']);
    assert.ok(got.journal.updatedAt > got.journal.createdAt);
    assert.deepEqual(got.trades.map((t) => [t.order, t.entry, t.r, t.pnlCents]),
      [[0, '21450.25', '-1.5', -100], [1, '', '', null]]);
  },

  async 'one journal a day, however it is asked for'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const tries = await Promise.allSettled([1, 2, 3].map(() => journals.create({ date: '2026-01-05' })));
      const made = tries.filter((t) => t.status === 'fulfilled').map((t) => t.value.id);
      const other = await journals.create({ date: '2026-01-06' });
      return {
        made,
        refused: tries.filter((t) => t.status === 'rejected').map((t) => [t.reason.code, t.reason.id, t.reason instanceof DataError]),
        moved: await refusal(() => journals.update(other.id, { date: '2026-01-05' })),
        stayed: (await journals.get(other.id)).date,
        free: (await journals.update(other.id, { date: '2026-01-07' })).date,
        count: (await journals.list()).length,
      };
    });
    assert.equal(got.made.length, 1);
    assert.deepEqual(got.refused, Array(2).fill(['duplicate', got.made[0], true]));
    assert.deepEqual([got.moved.code, got.moved.id], ['duplicate', got.made[0]]);
    assert.deepEqual([got.stayed, got.free, got.count], ['2026-01-06', '2026-01-07', 2]);
  },

  async 'removing takes what belongs to it, and nothing else'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const [a, b] = [await journals.create({ date: '2026-01-05' }), await journals.create({ date: '2026-01-06' })];
      const [one, two] = [await trades.create(a.id), await trades.create(a.id)];
      const theirs = await trades.create(b.id);
      const file = await picture();
      for (const tradeId of [null, one.id, two.id]) await images.add({ journalId: a.id, tradeId, kind: 'entry', file });
      await images.add({ journalId: b.id, kind: 'exit', file });
      const out = { refusals: [
        await refusal(() => trades.create('nobody', {})),
        await refusal(() => images.add({ journalId: 'nobody', kind: 'entry', file })),
        await refusal(() => images.add({ journalId: a.id, tradeId: 'nobody', kind: 'entry', file })),
        await refusal(() => images.add({ journalId: a.id, tradeId: theirs.id, kind: 'entry', file })),
      ].map((r) => r?.code) };
      const events = [];
      subscribe((change) => events.push(change));
      await trades.remove(one.id);
      out.afterTrade = [(await trades.list(a.id)).length, (await images.list({ journalId: a.id })).length,
        (await images.list({ journalId: a.id, tradeId: null })).length];
      await journals.remove(a.id);
      await journals.remove(a.id);
      out.afterJournal = [(await journals.list()).length, (await trades.list(a.id)).length,
        (await images.list({ journalId: a.id })).length, (await trades.list(b.id)).length,
        (await images.list({ journalId: b.id })).length];
      out.gone = await refusal(() => trades.update(two.id, { notes: 'late' }));
      out.events = events.map((e) => [e.store, e.id === null, e.journalId === a.id]);
      return out;
    });
    assert.deepEqual(got.refusals, ['missing', 'missing', 'missing', 'invalid']);
    assert.deepEqual(got.afterTrade, [1, 2, 1]);
    assert.deepEqual(got.afterJournal, [1, 0, 0, 1, 1]);
    assert.equal(got.gone.code, 'missing');
    assert.deepEqual(got.events, [['trades', false, true], ['images', true, true],
      ['journals', false, false], ['trades', true, true], ['images', true, true]]);
  },

  async 'quick saves and two tabs keep each other\'s fields, and hear of them'() {
    const shared = await context();
    const [one, two] = [await visit(await shared.newPage()), await visit(await shared.newPage())];
    await two.evaluate(() => {
      window.heard = [];
      // Reads at once: the change must already be there.
      subscribe(async (change) => heard.push([change.store, change.id, (await journals.get(change.id))?.id]));
    });
    const id = await one.evaluate(async () => (await journals.create({ date: '2026-02-02' })).id);
    await two.waitForFunction(() => heard.length === 1);
    assert.deepEqual(await two.evaluate(() => heard[0]), ['journals', id, id]);
    const save = (page, names) => page.evaluate(([key, list]) => Promise.all(list.map((name) => journals.update(
      key, ['bias', 'draw', 'levels'].includes(name) ? { premarket: { [name]: name } } : { [name]: name },
    ))), [id, names]);
    await Promise.all([save(one, ['notes', 'bias', 'missed']), save(two, ['draw', 'violations', 'levels'])]);
    const journal = await one.evaluate((key) => journals.get(key), id);
    for (const name of ['notes', 'missed', 'violations']) assert.equal(journal[name], name);
    for (const name of ['bias', 'draw', 'levels']) assert.equal(journal.premarket[name], name);
    const quiet = await one.evaluate(async (key) => {
      let calls = 0;
      const stop = subscribe(() => { calls += 1; });
      await journals.update(key, { notes: 'x' });
      stop();
      await journals.update(key, { notes: 'y' });
      return calls;
    }, id);
    assert.equal(quiet, 1);
  },

  async 'two versions of a page, a text or a list are put together when it is known what they were written on'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const day = await journals.create({ date: '2026-02-02', page: [{ text: 'a\nb\nc' }, { image: 'i' }, { text: 'd' }],
        missed: 'one\ntwo\nthree', premarket: { bias: 'up' }, tags: ['AMD', 'OTE'], pnlCents: 5 });
      const mine = { page: [{ text: 'a\nb mine\nc' }, { image: 'i' }, { text: 'd' }], missed: 'one\ntwo more\nthree',
        premarket: { bias: 'up\nmine' }, tags: ['AMD', 'OTE', 'SMT'], pnlCents: 7 };
      await journals.update(day.id, { page: [{ text: 'A\nb theirs' }, { image: 'i' }, { image: 'j' }, { text: 'd' }], missed: 'One\ntwo',
        premarket: { bias: 'down', draw: 'high' }, tags: ['ote', 'PO3'], pnlCents: 6 });
      const both = await journals.update(day.id, mine, { seen: day });
      const over = await journals.update(day.id, { missed: 'blind' });
      const { id } = await trades.create(day.id, { setup: 'one\ntwo', entry: '1', tags: ['AMD'] });
      await trades.update(id, { setup: 'One\ntwo', entry: '2', tags: [] });
      const trade = await trades.update(id, { setup: 'one\ntwo more', entry: '3', tags: ['AMD', 'SMT'] },
        { seen: { setup: 'one\ntwo', tags: ['AMD'] } });
      return { both, over: over.missed, trade: [trade.setup, trade.entry, trade.tags] };
    });
    assert.deepEqual(got.both.page, [{ text: 'A\nb mine\nb theirs' }, { image: 'i' }, { image: 'j' }, { text: 'd' }]);
    assert.deepEqual([got.both.missed, got.both.premarket.bias, got.both.premarket.draw, got.both.pnlCents],
      ['One\ntwo more', 'down\nmine', 'high', 7]);
    assert.deepEqual(got.both.tags, ['SMT', 'ote', 'PO3']);
    assert.equal(got.over, 'blind');
    assert.deepEqual(got.trade, ['One\ntwo more', '3', ['SMT']]);
  },

  async 'two versions that together are longer than fits are kept whole, and can be written on'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const day = await journals.create({ date: '2026-02-02', missed: 'begin', page: [{ text: 'begin' }] });
      const [mine, theirs] = ['m', 't'].map((letter) => ({ missed: letter.repeat(15000), page: [{ text: letter.repeat(150000) }] }));
      await journals.update(day.id, theirs);
      const both = await journals.update(day.id, mine, { seen: day });
      const more = await journals.update(day.id, { missed: `${both.missed}!`, page: [...both.page, { text: '!' }] }, { seen: both });
      const size = ({ missed, page }) => [missed.length, page.reduce((sum, { text }) => sum + text.length, 0)];
      await journals.update(day.id, { missed: 'short' }, { seen: more });
      return {
        both: size(both), more: size(more),
        again: (await refusal(() => journals.update(day.id, { missed: 'x'.repeat(20001) }, { seen: { missed: 'short' } }))).field,
      };
    });
    assert.deepEqual(got, { both: [30001, 300000], more: [30002, 300001], again: 'missed' });
  },

  async 'what does not fit is refused'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-02-02' });
      const trade = await trades.create(id);
      const day = (patch) => () => journals.update(id, patch);
      const deal = (patch) => () => trades.update(trade.id, patch);
      const pay = (patch) => () => transactions.create(
        { type: 'expense', amountCents: 100, date: '2026-01-01', category: 'Resets', ...patch });
      const calls = {
        date: [() => journals.create({ date: '2026-02-30' }), () => journals.create({}), day({ date: null }), pay({ date: '2026-13-01' })],
        pnlCents: [day({ pnlCents: 1.5 }), day({ pnlCents: 1e13 + 1 }), day({ pnlCents: '5' }), deal({ pnlCents: NaN })],
        notes: [day({ notes: 'x'.repeat(20001) }), day({ notes: 5 })],
        id: [day({ id: 'x' })], createdAt: [day({ createdAt: 1 })], journalId: [deal({ journalId: 'x' })],
        whatever: [day({ whatever: 1 })], 'premarket.other': [day({ premarket: { other: '' } })],
        premarket: [day({ premarket: null })], tags: [day({ tags: 'AMD' })],
        entry: [deal({ entry: '-5' }), deal({ entry: '1e5' }), deal({ entry: '1,23' }), deal({ entry: '.' })],
        r: [deal({ r: 'two' })], direction: [deal({ direction: 'up' })],
        instrument: [deal({ instrument: 'x'.repeat(201) })],
        amountCents: [pay({ amountCents: 0 }), pay({ amountCents: -5 }), pay({ amountCents: null })],
        type: [pay({ type: 'gift' })], category: [pay({ category: 'Refunds' }), pay({ type: 'income' }), pay({ category: undefined })],
      };
      const wrong = [];
      for (const [field, list] of Object.entries(calls)) {
        for (const [i, call] of list.entries()) {
          const why = await refusal(call);
          if (why?.code !== 'invalid' || why.name !== 'DataError' || why.field !== field) wrong.push([field, i, why]);
        }
      }
      const after = await trades.update(trade.id, { r: '−2', size: '.5', direction: '' });
      return { wrong, after: [after.r, after.size], kept: (await transactions.list()).length };
    });
    assert.deepEqual(got, { wrong: [], after: ['-2', '.5'], kept: 0 });
  },

  async 'images are proven, kept whole and put in order'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const journalId = (await journals.create({ date: '2026-02-02' })).id;
      const add = (file, more) => images.add({ journalId, kind: 'entry', file, ...more });
      const png = await picture();
      const gif = new Blob([Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0))]);
      const kept = [];
      for (const file of [png, await picture('image/jpeg'), await picture('image/webp'), gif]) kept.push(await add(file));
      const bad = [
        new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }),
        new Blob(['<svg/>'], { type: 'image/png' }), new Blob([]), 'image.png',
        png.slice(0, 20), new Blob([png, new Uint8Array(15 * 1024 * 1024)]),
      ];
      const refused = [];
      for (const file of bad) refused.push(await refusal(() => add(file)));
      const kind = await refusal(() => add(png, { kind: 'selfie' }));
      const ids = kept.map((image) => image.id);
      await images.reorder([ids[2], ids[0]]);
      await images.update(ids[1], { caption: 'Open' });
      const list = await images.list({ journalId });
      const same = async (a, b) => (await a.text()) === (await b.text());
      return {
        types: kept.map((image) => [image.type, image.width, image.height, image.blob.type, 'bytes' in image]),
        refused: refused.map((r) => [r?.code, r?.field]), messages: refused.map((r) => r?.message), kind: kind.field,
        order: list.map((image) => ids.indexOf(image.id)), caption: list[1].caption,
        whole: await same(list[2].blob, png),
        twice: (await refusal(() => images.reorder([ids[0], ids[0]]))).code,
      };
    });
    assert.deepEqual(got.types, [['png', 6, 4], ['jpeg', 6, 4], ['webp', 6, 4], ['gif', 1, 1]]
      .map(([t, w, h]) => [`image/${t}`, w, h, `image/${t}`, false]));
    assert.deepEqual(got.refused, Array(6).fill(['invalid', 'file']));
    assert.match(got.messages[0], /Only PNG/);
    assert.match(got.messages[4], /damaged/);
    assert.match(got.messages[5], /15 MB/);
    assert.deepEqual([got.kind, got.order, got.caption, got.whole, got.twice],
      ['kind', [2, 1, 0, 3], 'Open', true, 'invalid']);
  },

  async 'tags and transactions'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const out = { before: await tags.list() };
      const { id } = await journals.create({ date: '2026-02-02', tags: ['AMD'] });
      out.known = await tags.add(' amd ');
      out.fresh = await tags.add('Silver bullet');
      await tags.remove('Amd');
      out.after = await tags.list();
      out.kept = (await journals.get(id)).tags;
      const fields = { id: 'form-1', type: 'expense', description: 'Eval', amountCents: 14900, date: '2026-01-02', category: 'Resets' };
      await Promise.all([transactions.create(fields), transactions.create(fields)]);
      const pay = await transactions.create({ type: 'income', amountCents: 5, date: '2026-01-03', category: 'Refunds' });
      out.half = (await refusal(() => transactions.update(pay.id, { type: 'expense' }))).field;
      await transactions.update(pay.id, { type: 'expense', category: 'Other' });
      out.list = (await transactions.list()).map((t) => [t.date, t.type, t.category]);
      await transactions.remove(pay.id);
      out.left = (await transactions.list()).length;
      return out;
    });
    assert.equal(got.before.length, 16);
    assert.deepEqual([got.known, got.fresh, got.kept, got.half, got.left], ['AMD', 'Silver bullet', ['AMD'], 'category', 1]);
    assert.ok(got.after.includes('Silver bullet') && !got.after.includes('AMD'));
    assert.deepEqual(got.list, [['2026-01-03', 'expense', 'Other'], ['2026-01-02', 'expense', 'Resets']]);
    await visit(page);
    assert.equal((await page.evaluate(() => tags.list())).includes('AMD'), false); // not seeded again
  },

  async 'another browser sees nothing of it'() {
    const [from, to] = [await open(), await open()];
    await from.evaluate(() => journals.create({ date: '2026-02-02' }));
    assert.deepEqual(await Promise.all([from, to].map((page) => page.evaluate(async () => (await journals.list()).length))), [1, 0]);
  },

  async 'no room, no database, and a newer version are said plainly'() {
    const page = await open();
    const full = await page.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-02-02', notes: 'before' });
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = () => { throw new DOMException('', 'QuotaExceededError'); };
      const heard = [];
      subscribe((change) => heard.push(change));
      const why = await refusal(() => journals.update(id, { notes: 'after' }));
      IDBObjectStore.prototype.put = put;
      return [why.code, heard.length, (await journals.get(id)).notes];
    });
    assert.deepEqual(full, ['full', 0, 'before']);

    // The open page must step aside for an upgrade, then say that it is out of date.
    const newer = await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('aevum', 99);
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onblocked = reject;
      });
      return refusal(() => journals.list());
    });
    assert.equal(newer.code, 'unavailable');
    assert.match(newer.message, /Reload/);

    const shut = await context();
    await shut.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
      get() { throw new DOMException('', 'SecurityError'); },
    }));
    const none = await visit(await shut.newPage());
    assert.equal((await none.evaluate(() => refusal(() => journals.list()))).code, 'unavailable');
  },

  async 'a database from before comes along as it is, and what was waiting to be sent still waits'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const [{ MIGRATIONS }, { ask, openDatabase }] = await Promise.all(['schema', 'database'].map((name) => import(`/js/data/${name}.js`)));
      const before = 4; // the version that had settings and no bases
      const old = await new Promise((resolve, reject) => {
        const request = indexedDB.open('from-before', before);
        request.onupgradeneeded = () => { for (const step of MIGRATIONS.slice(0, before)) step(request.result, request.transaction); };
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      const rows = {
        transactions: { id: 'p', date: '2026-02-02', amountCents: 5 }, settings: { id: 'trading', startingBalanceCents: 7 },
        outbox: { key: ['transactions', 'p'], mark: 'm' }, synced: { key: ['transactions', 'p'], rev: 3, gone: false }, meta: { key: 'cursor', value: 3 },
      };
      const tx = old.transaction(Object.keys(rows), 'readwrite');
      for (const [name, row] of Object.entries(rows)) await ask(tx.objectStore(name).put(row));
      old.onversionchange = () => old.close(); // as an open tab does
      const db = await openDatabase('from-before');
      const now = {};
      for (const name of Object.keys(rows)) [now[name]] = await ask(db.transaction(name).objectStore(name).getAll());
      const bases = await ask(db.transaction('bases').objectStore('bases').count());
      db.close();
      return { rows, now, bases, version: [db.version, MIGRATIONS.length] };
    });
    assert.deepEqual(got.now, got.rows);
    assert.equal(got.bases, 0);
    assert.equal(got.version[0], got.version[1]);
  },

  async 'money'() {
    const page = await open();
    const got = await page.evaluate(() => {
      const parse = (text) => { try { return money.parseMoney(text); } catch (error) { return error.code; } };
      const { formatMoney: f, editMoney: e } = money;
      return {
        good: ['1,234.5', '$350', '+350', '-200', '−200', '(200)', '.5', '-$1,000.05', '$-3', '($2.10)', '', '  ', null, '-0', '1.15', '10000000000000', '99999999999.99', '—200', '–$1.50', '$—3'].map(parse),
        bad: ['1.234', '12abc', '1,23,4', '1,23', ',5', '.', '$', '-', '--5', '(-5)', '1 000', '1e3', '100000000001', 'NaN', '—'].map(parse),
        shown: [f(35000), f(35000, { sign: true }), f(-20000),
          f(-20000, { sign: true }), f(0, { sign: true }), f(5), f(123456789012), f(null)],
        typed: [e(35000), e(-20050), e(5), e(0), e(null)],
        round: [1, 99, -100, 123456, 1e13].every((cents) => parse(e(cents)) === cents && parse(f(cents)) === cents),
        minusZero: Object.is(parse('-0'), 0),
        r: [
          { direction: 'long', entry: '100', stop: '90', exit: '125' }, { direction: 'short', entry: '100', stop: '110', exit: '105' },
          { direction: '', entry: '1,000', stop: '990', exit: '1,010' }, { direction: 'long', entry: '100', stop: '100', exit: '1' },
          { direction: 'long', entry: '100', stop: '', exit: '1' }, { direction: 'long', entry: '100', stop: '110', exit: '120' },
        ].map(results.suggestR),
      };
    });
    assert.deepEqual(got.good, [123450, 35000, 35000, -20000, -20000, -20000, 50, -100005, -300, -210,
      null, null, null, 0, 115, 'invalid', 9999999999999, -20000, -150, -300]);
    assert.deepEqual(got.bad, Array(15).fill('invalid'));
    assert.deepEqual(got.shown, ['$350.00', '+$350.00', '−$200.00', '−$200.00', '$0.00', '$0.05', '$1,234,567,890.12', '']);
    assert.deepEqual(got.typed, ['350', '-200.50', '0.05', '0', '']);
    assert.deepEqual([got.round, got.minusZero], [true, true]);
    assert.deepEqual(got.r, [2.5, -0.5, 1, null, null, null]);
  },

  async 'an R is read as it is shown, and trades are put in order'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-12-10' });
      const made = [];
      for (const instrument of ['A', 'B', 'C']) made.push((await trades.create(id, { instrument })).id);
      const put = async (key, text) => {
        try { return (await trades.update(made[0], { [key]: text }))[key]; } catch (error) { return error.code; }
      };
      const r = [];
      for (const text of ['+2', '2R', '+2.00R', '−1.5 R', '–1', '—1r', '1,105', 'R', '+', '+-2', '2RR', '2 R 3']) r.push(await put('r', text));
      const entry = [];
      for (const text of ['1,105', '2R', '—5', '1,10']) entry.push(await put('entry', text));
      await trades.reorder([made[2], made[0], made[1]]);
      const names = (await trades.list(id)).map(({ instrument }) => instrument).join('');
      const twice = await trades.reorder([made[0], made[0]]).catch((error) => error.message);
      return { r, entry, names, twice };
    });
    assert.deepEqual(got.r, ['2', '2', '2.00', '-1.5', '-1', '-1', '1105', ...Array(5).fill('invalid')]);
    assert.deepEqual(got.entry, ['1105', 'invalid', 'invalid', 'invalid']);
    assert.deepEqual([got.names, got.twice], ['CAB', 'Each trade can be placed only once.']);
  },

  async 'days are the same everywhere, and today is the visitor\'s own'() {
    const moment = new Date('2026-12-31T10:30:00Z');
    for (const [timezoneId, today] of [['Pacific/Auckland', '2026-12-31'], ['America/Los_Angeles', '2026-12-31'],
      ['Pacific/Kiritimati', '2027-01-01'], ['Pacific/Pago_Pago', '2026-12-30']]) {
      const made = await context({ timezoneId });
      const page = await made.newPage();
      await page.clock.setFixedTime(moment);
      await visit(page);
      const got = await page.evaluate(() => {
        const { monthGrid, formatDate, addMonths, isDate, today: now } = dates;
        const shape = (month) => {
          const weeks = monthGrid(month);
          const days = weeks.flat();
          return [weeks.length, days[0].date, days.at(-1).date, days.filter((d) => d.inMonth).length, weeks.every((w) => w.length === 7)];
        };
        // Every day for years, against the calendar the browser itself keeps.
        let wrong = 0;
        for (let t = Date.UTC(1999, 0, 1); t < Date.UTC(2033, 0, 1); t += 864e5) {
          const day = new Date(t).toISOString().slice(0, 10);
          const name = new Date(t).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
          if (!isDate(day) || formatDate(day, 'weekday') !== name) wrong += 1;
        }
        return {
          today: now(), wrong, late: [now(new Date(2026, 2, 8, 23, 59)), now(new Date(2026, 2, 9, 0, 1))],
          grids: ['2026-02', '2026-08', '2028-02', '2026-12'].map(shape),
          text: ['long', 'medium', 'short', 'weekday'].map((style) => formatDate('2026-12-10', style)),
          month: formatDate('2026-12', 'month'), none: formatDate('2026-02-30'),
          moves: [addMonths('2026-12', 1), addMonths('2026-01', -1), addMonths('2026-05', -29), addMonths('2026-05', 0)],
          real: ['2028-02-29', '2026-02-29', '2100-02-29', '2000-02-29', '2026-04-31', '2026-1-1', '2026-00-10', null].map(isDate),
        };
      });
      assert.deepEqual(got, {
        // 10:30 UTC is 23:30 in Auckland and 02:30 in Los Angeles.
        today, wrong: 0, late: ['2026-03-08', '2026-03-09'],
        grids: [[4, '2026-02-01', '2026-02-28', 28, true], [6, '2026-07-26', '2026-09-05', 31, true],
          [5, '2028-01-30', '2028-03-04', 29, true], [5, '2026-11-29', '2027-01-02', 31, true]],
        text: ['Thursday, December 10, 2026', 'Dec 10, 2026', 'Dec 10', 'Thu'], month: 'December 2026', none: '',
        moves: ['2027-01', '2025-12', '2023-12', '2026-05'],
        real: [true, false, false, true, false, false, false, false],
      }, timezoneId);
    }
  },

  async 'years of records list quickly'() {
    const page = await open();
    const { ms, days } = await page.evaluate(async () => {
      const { ask, write } = await import('/js/data/database.js');
      // Whole records, as the store makes them, copied many times in one transaction.
      const day = await journals.create({ date: '2020-01-01' });
      const deal = await trades.create(day.id, { notes: 'n'.repeat(500) });
      await journals.remove(day.id);
      await write(['journals', 'trades'], async (store) => {
        let date = '2024-01';
        for (let m = 0; m < 20; m += 1, date = dates.addMonths(date, 1)) {
          for (let d = 1; d <= 25; d += 1) {
            const id = `${m}-${d}`;
            await ask(store('journals').add({ ...day, id, date: `${date}-${String(d).padStart(2, '0')}` }));
            for (let t = 0; t < 6; t += 1) await ask(store('trades').add({ ...deal, id: `${id}-${t}`, journalId: id, order: t, pnlCents: t }));
          }
        }
      });
      const from = performance.now();
      const list = await journals.list();
      return { ms: performance.now() - from, days: list.filter((day) => day.result.pnlCents === 15).length };
    });
    assert.equal(days, 500);
    assert.ok(ms < 500, `took ${ms} ms`);
    return `${Math.round(ms)} ms`;
  },
};

run(tests);
