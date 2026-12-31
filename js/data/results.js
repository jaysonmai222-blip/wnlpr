// The only place results are worked out. Pure functions of the records; null is never zero.

const statusOf = (cents) => {
  if (cents == null) return 'unrecorded';
  if (cents === 0) return 'neutral';
  return cents > 0 ? 'win' : 'loss';
};

export function dayResult(journal, trades = []) {
  const counts = { win: 0, loss: 0, neutral: 0, unrecorded: 0 };
  let sum = 0;
  for (const trade of trades) {
    counts[statusOf(trade.pnlCents)] += 1;
    sum += trade.pnlCents ?? 0;
  }
  let pnlCents = journal?.pnlCents ?? null;
  let source = pnlCents == null ? null : 'manual';
  if (counts.unrecorded < trades.length) {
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

/**
 * What a trade really returned for each 1R risked: { r }, or { why } it cannot be told.
 * A break-even is 0R, whatever price did later or was written down as possible. The R written in the
 * Journal comes before the one its prices give; one that calls a loss a gain, or the reverse, is not believed.
 */
export function realizedR(trade) {
  const { pnlCents } = trade;
  if (pnlCents == null) return { why: 'unfinished' };
  const written = String(trade.r ?? '').trim() === '' ? null : Number(trade.r);
  const known = [written, suggestR(pnlCents === 0 ? { ...trade, exit: trade.entry } : trade)].filter(Number.isFinite);
  if (!known.length) return { why: 'riskless' };
  if (pnlCents === 0) return { r: 0 };
  const r = known.find((one) => one === 0 || one > 0 === pnlCents > 0);
  return r === undefined ? { why: 'contradictory' } : { r };
}

const mean = (list) => (list.length ? list.reduce((sum, r) => sum + r, 0) / list.length : null);

/**
 * The course of the realized results from `from` on, both of days whose trades add up and of days with
 * one figure. days: journals.list({ trades: true }). startCents: the balance before the first of them all, or null.
 * points hold one entry for each day with a result; totalCents counts from the beginning of the period.
 */
export function performance(days, { from = null, startCents = null } = {}) {
  const points = [];
  const ratios = [];
  const leftOut = { unfinished: 0, riskless: 0, contradictory: 0 };
  let before = 0;
  let sum = 0;
  for (const { date, result, trades } of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const { pnlCents } = result;
    if (from && date < from) {
      before += pnlCents ?? 0;
      continue;
    }
    if (pnlCents != null) points.push({ date, pnlCents, totalCents: sum += pnlCents });
    for (const trade of trades) {
      const { r, why } = realizedR(trade);
      if (why) leftOut[why] += 1;
      else ratios.push(r);
    }
  }
  const netCents = points.length ? sum : null;
  const openingCents = startCents == null ? null : startCents + before;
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
  };
}
