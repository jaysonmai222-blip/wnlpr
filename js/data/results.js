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
  };
  const days = { win: 'winningDays', loss: 'losingDays', neutral: 'neutralDays', unrecorded: 'unrecordedDays' };
  for (const { date, result } of summaries) {
    if ((from && date < from) || (to && date > to)) continue;
    if (result.pnlCents != null) total.pnlCents = (total.pnlCents ?? 0) + result.pnlCents;
    for (const key of ['tradeCount', 'wins', 'losses', 'breakeven']) total[key] += result[key];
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
