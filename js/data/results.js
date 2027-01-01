// The only place results are worked out. Pure functions of the records; null is never zero.

const statusOf = (cents) => {
  if (cents == null) return 'unrecorded';
  if (cents === 0) return 'neutral';
  return cents > 0 ? 'win' : 'loss';
};

// A figure typed for the day stands until every trade has a P&L of its own; from then on their sum counts.
export function dayResult(journal, trades = []) {
  const counts = { win: 0, loss: 0, neutral: 0, unrecorded: 0 };
  let sum = 0;
  for (const trade of trades) {
    counts[statusOf(trade.pnlCents)] += 1;
    sum += trade.pnlCents ?? 0;
  }
  let pnlCents = journal?.pnlCents ?? null;
  let source = pnlCents == null ? null : 'manual';
  if (counts.unrecorded < trades.length && (source === null || counts.unrecorded === 0)) {
    source = 'trades';
    // Zero so far, with a trade still to be filled in, is not yet a break-even day.
    pnlCents = sum === 0 && counts.unrecorded > 0 ? null : sum;
  }
  return {
    pnlCents,
    status: statusOf(pnlCents),
    tradeCount: trades.length,
    wins: counts.win,
    losses: counts.loss,
    breakeven: counts.neutral,
    unrecorded: counts.unrecorded,
    source,
  };
}

// `from` and `to` are dates, both included.
export function summarise(summaries, from = null, to = null) {
  const total = {
    pnlCents: null, tradeCount: 0, wins: 0, losses: 0, breakeven: 0, winRate: null,
    winningDays: 0, losingDays: 0, neutralDays: 0, unrecordedDays: 0,
    unrecordedTrades: 0, // without a P&L, on days with a result too
  };
  const days = { win: 'winningDays', loss: 'losingDays', neutral: 'neutralDays', unrecorded: 'unrecordedDays' };
  for (const { date, result } of summaries) {
    if ((from && date < from) || (to && date > to)) continue;
    if (result.pnlCents != null) total.pnlCents = (total.pnlCents ?? 0) + result.pnlCents;
    for (const key of ['tradeCount', 'wins', 'losses', 'breakeven']) total[key] += result[key];
    total.unrecordedTrades += result.unrecorded;
    total[days[result.status]] += 1;
  }
  const decided = total.wins + total.losses;
  if (decided) total.winRate = total.wins / decided;
  return total;
}

export function totals(transactions) {
  let spentCents = 0;
  let earnedCents = 0;
  for (const { type, amountCents } of transactions) {
    if (type === 'expense') spentCents += amountCents;
    else earnedCents += amountCents;
  }
  return { spentCents, earnedCents, netCents: earnedCents - spentCents };
}

const price = (value) => {
  const text = String(value ?? '').replaceAll(',', '').trim();
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null;
};

// R from the prices, to two places. Without a direction the side of the stop tells it. A stop on
// the wrong side of the entry was moved there later and says nothing about the risk taken.
export function suggestR({ direction, entry, stop, exit }) {
  const [from, risk, out] = [entry, stop, exit].map(price);
  if (from == null || risk == null || out == null || from === risk) return null;
  if ((direction === 'long' && risk > from) || (direction === 'short' && risk < from)) return null;
  return Math.round(((out - from) / (from - risk)) * 100) / 100 || 0;
}

const writtenR = ({ r }) => (String(r ?? '').trim() === '' ? null : Number(r));

/**
 * What a trade really returned for each 1R risked: { r }, or { why } it cannot be told.
 * A break-even is always 0R, whatever its stop, its prices or the R written down. The R written in the
 * Journal comes before the one its prices give; one that calls a loss a gain, or the reverse, is not believed.
 */
export function realizedR(trade) {
  const { pnlCents } = trade;
  if (pnlCents == null) return { why: 'unfinished' };
  if (pnlCents === 0) return { r: 0 };
  const known = [writtenR(trade), suggestR(trade)].filter(Number.isFinite);
  if (!known.length) return { why: 'riskless' };
  const r = known.find((one) => one === 0 || one > 0 === pnlCents > 0);
  return r === undefined ? { why: 'contradictory' } : { r };
}

const ROUNDING = 0.05; // R; nobody means anything by less

/**
 * What to point out at a trade about its R, or null: { why, written, worked, r }. worked is the R of its prices.
 * 'contradictory': the R it goes by has the opposite sign of the P&L, and r is what counts instead, or null.
 * 'different': the written R counts, and the prices give another.
 */
export function doubtR(trade) {
  const { pnlCents } = trade;
  const [written, worked] = [writtenR(trade), suggestR(trade)];
  if (pnlCents === 0) return null;
  const { r = null, why } = realizedR(trade);
  if (why === 'contradictory' || (pnlCents != null && written !== null && r !== written)) {
    return { why: 'contradictory', written, worked, r };
  }
  if (written === null || worked === null || Math.abs(written - worked) <= ROUNDING + 1e-9) return null;
  // Without a direction, a stop moved past the entry makes the prices read as the opposite trade.
  if (!trade.direction && written * worked < 0) return null;
  return { why: 'different', written, worked, r: written };
}

const mean = (list) => (list.length ? list.reduce((sum, r) => sum + r, 0) / list.length : null);

/**
 * The course of the realized results from `from` to `to`, both included, both of days whose trades add up and
 * of days with one figure. days: journals.list({ trades: true }). startCents: the balance before the first of them
 * all, or null. points hold one entry for each day with a result: totalCents counts from the beginning of the
 * period, equityCents is the balance that evening, or null. missing and missingBefore are summarise()'s counts of
 * what has no P&L, in the period and before it; laterDays are those with results or trades after `to`.
 */
export function performance(days, { from = null, to = null, startCents = null } = {}) {
  const points = [];
  const ratios = [];
  const leftOut = { unfinished: 0, riskless: 0, contradictory: 0 };
  const inOrder = [...days].sort((a, b) => (a.date < b.date ? -1 : 1));
  const earlier = summarise(from ? inOrder.filter(({ date }) => date < from) : []);
  const inPeriod = inOrder.filter(({ date }) => !(from && date < from) && !(to && date > to));
  const openingCents = startCents == null ? null : startCents + (earlier.pnlCents ?? 0);
  let sum = 0;
  for (const { date, result: { pnlCents }, trades } of inPeriod) {
    if (pnlCents != null) {
      sum += pnlCents;
      points.push({ date, pnlCents, totalCents: sum, equityCents: openingCents == null ? null : openingCents + sum });
    }
    for (const trade of trades) {
      const { r, why } = realizedR(trade);
      if (why) leftOut[why] += 1;
      else ratios.push(r);
    }
  }
  const netCents = points.length ? sum : null;
  const [averageWin, averageLoss] = [mean(ratios.filter((r) => r > 0)), mean(ratios.filter((r) => r < 0))];
  return {
    points,
    netCents,
    openingCents,
    equityCents: openingCents == null ? null : openingCents + sum,
    growth: openingCents > 0 && netCents != null ? netCents / openingCents : null, // 0.1 is 10%
    averageR: mean(ratios),
    averageWin,
    averageLoss,
    rewardToRisk: averageWin != null && averageLoss != null ? averageWin / -averageLoss : null,
    measured: ratios.length,
    leftOut,
    missing: summarise(inPeriod),
    missingBefore: earlier,
    laterDays: inOrder.filter(({ date, result, trades }) => to && date > to && (result.pnlCents != null || trades.length)).length,
  };
}
