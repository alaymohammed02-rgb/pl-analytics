// Example bot: raises pairs and two high cards, otherwise checks or folds to bets.
function decide(view) {
  const L = view.legal;
  const [a, b] = view.myCards;
  const high = 'TJQKA';
  const strong = a[0] === b[0] || (high.includes(a[0]) && high.includes(b[0]));
  if (strong && L.raise) return { type: L.raiseKind, amount: Math.min(L.raise.max, Math.max(L.raise.min, L.currentBet * 3 || view.bigBlind * 3)) };
  if (L.check) return { type: 'check' };
  if (strong || L.call <= view.bigBlind) return { type: 'call' };
  return { type: 'fold' };
}
