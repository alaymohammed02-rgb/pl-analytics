'use strict';
// Learning core: coach, practice bots and quiz generators.
// Pure logic shared by the browser page and the Node tests. It uses the same engine,
// evaluator and card code as the server (passed in as E), so there is one set of rules.
// Randomness: crypto.getRandomValues (browser and Node 22), rejection sampling, no bias.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.makeLearnCore = factory;
})(typeof self !== 'undefined' ? self : this, function makeLearnCore(E) {
  const { cardToString, stringToCard } = E.cards;
  const { evaluate, categoryOf } = E.evaluator;

  // ---------- randomness ----------
  const buf = new Uint32Array(64);
  let bi = 64;
  function u32() {
    if (bi >= 64) { globalThis.crypto.getRandomValues(buf); bi = 0; }
    return buf[bi++];
  }
  function randInt(n) {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) { const v = u32(); if (v < limit) return v % n; }
  }
  function shuffledDeck() {
    const d = [];
    for (let i = 0; i < 52; i++) d.push(i);
    for (let i = 51; i > 0; i--) { const j = randInt(i + 1); const t = d[i]; d[i] = d[j]; d[j] = t; }
    return d;
  }
  function pick(arr) { return arr[randInt(arr.length)]; }

  // ---------- names (Arabic) ----------
  const CAT_AR = ['ورقة عالية', 'زوج', 'زوجان', 'ثلاثية', 'ستريت (تسلسل)', 'فلاش (لون واحد)', 'فُل هاوس', 'أربعة من نوع (كاريه)', 'ستريت فلاش', 'رويال فلاش'];
  const RANK_AR = { A: 'آس', K: 'شايب', Q: 'بنت', J: 'ولد', T: '10' };
  const SUIT_AR = { s: 'بستوني ♠', h: 'قلب ♥', d: 'ديناري ♦', c: 'سباتي ♣' };

  /** Category index 0..9 (9 = royal flush, split out of straight flush for teaching). */
  function cat10(score) {
    const c = categoryOf(score);
    if (c === 8 && Math.floor(score / 65536) % 16 === 12) return 9;
    return c;
  }
  function handNameAr(cards) {
    return CAT_AR[cat10(evaluate(cards))];
  }
  const toInts = (a) => a.map((c) => (typeof c === 'string' ? stringToCard(c) : c));

  // ---------- equity ----------
  /** Monte Carlo equity against `opponents` unknown hands (the coach never sees bot cards). */
  function equityVsRandom(myCards, board, opponents, samples = 1200) {
    const mine = toInts(myCards);
    const b = toInts(board);
    const used = new Set(mine.concat(b));
    const rest = [];
    for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
    const need = opponents * 2 + (5 - b.length);
    let win = 0, tie = 0, share = 0;
    for (let s = 0; s < samples; s++) {
      for (let i = 0; i < need; i++) {
        const j = i + randInt(rest.length - i);
        const t = rest[i]; rest[i] = rest[j]; rest[j] = t;
      }
      let k = 0;
      const fb = b.slice();
      while (fb.length < 5) fb.push(rest[k++]);
      const my = evaluate(mine.concat(fb));
      let best = 0, nBest = 0;
      for (let o = 0; o < opponents; o++) {
        const sc = evaluate([rest[k++], rest[k++]].concat(fb));
        if (sc > best) { best = sc; nBest = 1; } else if (sc === best) nBest++;
      }
      if (my > best) win++;
      else if (my === best) { tie++; share += 1 / (nBest + 1); }
    }
    return { win: win / samples, tie: tie / samples, equity: (win + share) / samples };
  }

  /** Exact equity of hand A against a known hand B on a board of 3 or 4 cards. */
  function exactEquity(a, b, board) {
    const A = toInts(a), Bh = toInts(b), bd = toInts(board);
    const used = new Set(A.concat(Bh, bd));
    const rest = [];
    for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
    let wins = 0, ties = 0, n = 0;
    const run = (fb) => {
      const x = evaluate(A.concat(fb)), y = evaluate(Bh.concat(fb));
      n++;
      if (x > y) wins++; else if (x === y) ties++;
    };
    if (bd.length === 5) run(bd);
    else if (bd.length === 4) for (const c of rest) run(bd.concat([c]));
    else if (bd.length === 3) {
      for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) run(bd.concat([rest[i], rest[j]]));
    } else throw new Error('board must have 3 to 5 cards');
    return { win: wins / n, tie: ties / n, equity: (wins + ties / 2) / n, cases: n };
  }

  /** Unseen cards that, as the next card, make A win outright against the known hand B. */
  function outsAgainst(a, b, board) {
    const A = toInts(a), Bh = toInts(b), bd = toInts(board);
    const used = new Set(A.concat(Bh, bd));
    const outs = [];
    for (let c = 0; c < 52; c++) {
      if (used.has(c)) continue;
      const fb = bd.concat([c]);
      if (evaluate(A.concat(fb)) > evaluate(Bh.concat(fb))) outs.push(cardToString(c));
    }
    return outs;
  }

  /** Draws we hold (to explain the coach): flush draw, straight draws, with their outs. */
  function draws(myCards, board) {
    const mine = toInts(myCards), b = toInts(board);
    if (b.length < 3 || b.length > 4) return [];
    const now = cat10(evaluate(mine.concat(b)));
    const used = new Set(mine.concat(b));
    const flushOuts = [], straightOuts = [];
    for (let c = 0; c < 52; c++) {
      if (used.has(c)) continue;
      const cat = cat10(evaluate(mine.concat(b, [c])));
      if (now < 5 && cat >= 5 && cat !== 6 && cat !== 7) flushOuts.push(c);
      else if (now < 4 && cat === 4) straightOuts.push(c);
    }
    const out = [];
    if (flushOuts.length >= 8) out.push({ kind: 'flush', outs: flushOuts.length });
    if (straightOuts.length >= 8) out.push({ kind: 'oesd', outs: straightOuts.length });
    else if (straightOuts.length >= 4) out.push({ kind: 'gutshot', outs: straightOuts.length });
    return out;
  }

  // ---------- starting hands (a common beginner guideline, not solved play) ----------
  const RO = '23456789TJQKA';
  function handCode(cards) {
    const [a, b] = cards;
    let r1 = RO.indexOf(a[0]), r2 = RO.indexOf(b[0]);
    const suited = a[1] === b[1];
    if (r1 < r2) [r1, r2] = [r2, r1];
    if (r1 === r2) return RO[r1] + RO[r2];
    return RO[r1] + RO[r2] + (suited ? 's' : 'o');
  }
  const PREMIUM = new Set(['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo']);
  const STRONG = new Set(['TT', '99', 'AQs', 'AQo', 'AJs', 'KQs', 'ATs', 'KJs', 'QJs']);
  function startingTier(cards) {
    const code = handCode(cards);
    if (PREMIUM.has(code)) return 'premium';
    if (STRONG.has(code)) return 'strong';
    const pair = code.length === 2;
    const suited = code.endsWith('s');
    const r1 = RO.indexOf(code[0]), r2 = RO.indexOf(code[1]);
    if (pair) return 'speculative';
    if (suited && (code[0] === 'A' || r1 - r2 === 1) && r2 >= 3) return 'speculative';
    if (r2 >= 8) return 'speculative'; // two broadway cards
    return 'weak';
  }
  const TIER_AR = { premium: 'ممتازة', strong: 'قوية', speculative: 'تُلعب أحياناً (من موقع متأخر وبسعر رخيص)', weak: 'ضعيفة' };

  // ---------- coach ----------
  function liveOpponents(view) {
    return Math.max(1, view.players.filter((p) => !p.folded && p.seat !== view.mySeat).length);
  }
  function position(view) {
    // 0 = acts last after the flop (button), higher = earlier
    const seats = view.players.filter((p) => p.hasCards || p.allIn || !p.folded).map((p) => p.seat).sort((a, b) => a - b);
    const all = view.players.map((p) => p.seat).sort((a, b) => a - b);
    const n = all.length;
    const bi = all.indexOf(view.buttonSeat);
    const mi = all.indexOf(view.mySeat);
    const fromButton = (bi - mi + n) % n; // 0 = button
    void seats;
    if (fromButton === 0) return { key: 'late', ar: 'الموزّع (أفضل موقع)' };
    if (n >= 4 && fromButton === 1) return { key: 'late', ar: 'قبل الموزّع (موقع متأخر)' };
    if (view.mySeat === view.sbSeat || view.mySeat === view.bbSeat) return { key: 'blind', ar: 'في الرهانات الإجبارية (تتكلم أولاً بعد الفلوب)' };
    if (fromButton >= Math.ceil(n / 2) + 1) return { key: 'early', ar: 'موقع مبكر' };
    return { key: 'middle', ar: 'موقع متوسط' };
  }
  const pct = (x) => Math.round(x * 100) + '%';
  const nf = (n) => Number(n).toLocaleString('en-US');

  function sizeTo(view, frac) {
    const L = view.legal;
    if (!L.raise) return null;
    const potAfterCall = view.pot + (L.call || 0);
    let to = L.currentBet + Math.round(potAfterCall * frac);
    if (view.street === 'preflop' && L.currentBet <= view.bigBlind) {
      const limpers = view.players.filter((p) => p.bet === view.bigBlind && p.seat !== view.bbSeat).length;
      to = view.bigBlind * (3 + limpers);
    } else if (view.street === 'preflop') {
      to = L.currentBet * 3;
    }
    to = Math.max(L.raise.min, Math.min(L.raise.max, to));
    return to;
  }

  /**
   * Advice for the seat to act, from its own view only.
   * Returns {action, label, equity, needed, reasons[]} with Arabic text.
   */
  function coach(view, samples = 1500) {
    const L = view.legal;
    const opp = liveOpponents(view);
    const eq = equityVsRandom(view.myCards, view.board, opp, samples).equity;
    const call = L.call || 0;
    const needed = call > 0 ? call / (view.pot + call) : 0;
    const reasons = [];
    const pos = position(view);
    const fair = 1 / (opp + 1);
    reasons.push(`قوة يدك التقديرية: ${pct(eq)} ضد ${opp === 1 ? 'لاعب واحد' : opp + ' لاعبين'} (المعدل العادي ${pct(fair)}).`);
    if (view.board.length >= 3) {
      reasons.push('يدك الآن: ' + handNameAr(view.myCards.concat(view.board)) + '.');
      for (const d of draws(view.myCards, view.board)) {
        const name = d.kind === 'flush' ? 'سحب فلاش' : d.kind === 'oesd' ? 'سحب ستريت مفتوح من الطرفين' : 'سحب ستريت من الوسط';
        const left = view.board.length === 3 ? 2 : 1;
        reasons.push(`عندك ${name}: ${d.outs} ورقة تكملها. بقاعدة ${left === 2 ? '4' : '2'}: حوالي ${Math.min(100, d.outs * (left === 2 ? 4 : 2))}% أن تكتمل.`);
      }
    } else {
      const tier = startingTier(view.myCards);
      reasons.push(`يدك الأولى (${handCode(view.myCards)}) حسب دليل المبتدئين: ${TIER_AR[tier]}. موقعك: ${pos.ar}.`);
    }
    if (call > 0) reasons.push(`عليك دفع ${nf(call)} لتنافس على وعاء فيه ${nf(view.pot)}: تحتاج أن تفوز ${pct(needed)} من المرات على الأقل حتى لا تخسر على المدى البعيد.`);
    let action, label;
    const strongBar = Math.min(0.85, fair * 1.6 + 0.05);
    const valueBar = Math.min(0.7, fair * 1.25 + 0.02);
    if (view.street === 'preflop') {
      const tier = startingTier(view.myCards);
      const canRaise = !!L.raise;
      if ((tier === 'premium' || (tier === 'strong' && call <= view.bigBlind * 3)) && canRaise) {
        const to = sizeTo(view, 1);
        action = to >= L.raise.max ? { type: 'allin' } : { type: L.raiseKind, amount: to };
        label = to >= L.raise.max ? 'ادخل بكل رقائقك' : 'ارفع إلى ' + nf(to);
        reasons.push('اليد قوية: ارفع لتبني الوعاء وتُبعد الأيدي الضعيفة.');
      } else if ((tier === 'premium' || tier === 'strong') && call > 0) {
        action = { type: 'call' }; label = 'جارِ ' + nf(call);
        reasons.push('يد جيدة لكن الرفع كبير أمامك: المجاراة أهدأ.');
      } else if (tier === 'speculative' && call <= view.bigBlind * 2 && (pos.key === 'late' || pos.key === 'blind' || call === 0)) {
        action = call === 0 ? { type: 'check' } : { type: 'call' };
        label = call === 0 ? 'مرّر (تشيك)' : 'جارِ ' + nf(call);
        reasons.push('يد تحتاج أن تتحسن: ادخل فقط إذا كان السعر رخيصاً.');
      } else if (call === 0) {
        action = { type: 'check' }; label = 'مرّر (تشيك)';
        reasons.push('لا يوجد ما تدفعه: المرور مجاني.');
      } else {
        action = { type: 'fold' }; label = 'انسحب';
        reasons.push('اليد ضعيفة لهذا السعر: الانسحاب يوفّر رقائقك ليد أفضل.');
      }
    } else if (eq >= strongBar && L.raise) {
      const to = sizeTo(view, 0.66);
      const stackAfter = L.stack - (to - L.bet);
      const shove = to >= L.raise.max || stackAfter < view.pot * 0.5;
      action = shove ? { type: 'allin' } : { type: L.raiseKind, amount: to };
      label = shove ? 'ادخل بكل رقائقك' : (L.raiseKind === 'bet' ? 'راهن ' : 'ارفع إلى ') + nf(to);
      reasons.push('يدك على الأغلب الأقوى: راهن لتأخذ قيمة من الأيدي الأضعف.');
    } else if (call === 0) {
      if (eq >= valueBar && L.raise) {
        const to = sizeTo(view, 0.5);
        action = { type: L.raiseKind, amount: to }; label = 'راهن ' + nf(to);
        reasons.push('يدك فوق المعدل: رهان متوسط (نصف الوعاء).');
      } else {
        action = { type: 'check' }; label = 'مرّر (تشيك)';
        reasons.push('يدك ليست قوية بما يكفي للرهان: مرّر وشاهد الورقة التالية مجاناً.');
      }
    } else if (eq >= needed + 0.03) {
      action = { type: 'call' }; label = 'جارِ ' + nf(call);
      reasons.push(`فرصتك ${pct(eq)} أكبر من المطلوب ${pct(needed)}: المجاراة رابحة على المدى البعيد.`);
    } else {
      action = { type: 'fold' }; label = 'انسحب';
      reasons.push(`فرصتك ${pct(eq)} أقل من المطلوب ${pct(needed)}: المجاراة خاسرة على المدى البعيد.`);
    }
    return { action, label, equity: eq, needed, reasons, opponents: opp };
  }

  // ---------- practice bots ----------
  // easy: loose and passive (calls a lot, rarely raises)
  // medium: equity against pot odds, raises good hands
  // hard: medium plus position, semi-bluffs with draws and occasional bluffs
  function bot(view, level) {
    const L = view.legal;
    const call = L.call || 0;
    const opp = liveOpponents(view);
    const eq = equityVsRandom(view.myCards, view.board, opp, level === 'easy' ? 200 : 500).equity;
    const needed = call > 0 ? call / (view.pot + call) : 0;
    const fair = 1 / (opp + 1);
    const r = randInt(100);
    if (level === 'easy') {
      if (eq > fair * 1.7 && L.raise && r < 40) return { type: L.raiseKind, amount: L.raise.min };
      if (call === 0) return { type: 'check' };
      if (eq + 0.15 >= needed || r < 25) return { type: 'call' };
      return { type: 'fold' };
    }
    if (view.street === 'preflop') {
      const tier = startingTier(view.myCards);
      if ((tier === 'premium' || (tier === 'strong' && r < 60)) && L.raise) {
        const to = sizeTo(view, 1);
        return to >= L.raise.max ? { type: 'allin' } : { type: L.raiseKind, amount: to };
      }
      if (call === 0) return { type: 'check' };
      if ((tier === 'strong' || tier === 'premium') || (tier === 'speculative' && call <= view.bigBlind * (level === 'hard' ? 3 : 2))) return { type: 'call' };
      if (level === 'hard' && r < 5 && L.raise) return { type: L.raiseKind, amount: sizeTo(view, 1) };
      return { type: 'fold' };
    }
    const dr = level === 'hard' ? draws(view.myCards, view.board) : [];
    if (eq > fair * 1.6 + 0.05 && L.raise) {
      const to = sizeTo(view, r < 50 ? 0.5 : 0.75);
      return { type: L.raiseKind, amount: to };
    }
    if (call === 0) {
      if (level === 'hard' && L.raise && (dr.length || r < 12)) return { type: L.raiseKind, amount: sizeTo(view, 0.5) };
      return { type: 'check' };
    }
    if (eq >= needed + 0.02) return { type: 'call' };
    if (level === 'hard' && dr.length && eq >= needed - 0.05) return { type: 'call' };
    return { type: 'fold' };
  }

  // ---------- quizzes ----------
  function dealN(n) {
    return shuffledDeck().slice(0, n).map(cardToString);
  }

  function quizHandName() {
    // bias toward interesting hands: retry a few times for categories above one pair
    let cards;
    const want = randInt(10);
    for (let k = 0; k < 400; k++) {
      cards = dealN(7);
      const c = cat10(evaluate(toInts(cards)));
      if (c >= Math.min(want, 6) || k > 300) break;
    }
    const right = cat10(evaluate(toInts(cards)));
    const options = [right];
    while (options.length < 4) {
      const o = randInt(10);
      if (!options.includes(o)) options.push(o);
    }
    options.sort((a, b) => a - b);
    return {
      type: 'handName', hole: cards.slice(0, 2), board: cards.slice(2),
      question: 'ما أفضل يد تصنعها من ورقتيك و5 أوراق الطاولة؟',
      options: options.map((o) => ({ id: o, text: CAT_AR[o] })),
      answer: right,
      explain: 'أفضل 5 أوراق من السبعة تصنع: ' + CAT_AR[right] + '.',
    };
  }

  function quizWhoWins() {
    const c = dealN(9);
    const a = c.slice(0, 2), b = c.slice(2, 4), board = c.slice(4);
    const sa = evaluate(toInts(a.concat(board))), sb = evaluate(toInts(b.concat(board)));
    const answer = sa > sb ? 'a' : sb > sa ? 'b' : 'tie';
    return {
      type: 'whoWins', a, b, board,
      question: 'من يفوز في هذه المواجهة؟',
      options: [{ id: 'a', text: 'اللاعب أ' }, { id: 'b', text: 'اللاعب ب' }, { id: 'tie', text: 'تعادل' }],
      answer,
      explain: `أ: ${CAT_AR[cat10(sa)]} · ب: ${CAT_AR[cat10(sb)]}. ` + (answer === 'tie' ? 'نفس اليد بنفس الأوراق الجانبية: يقتسمان.' : (sa !== sb && cat10(sa) === cat10(sb) ? 'نفس نوع اليد، والفرق في الورقة الأعلى أو الورقة الجانبية (الكيكر).' : '')),
    };
  }

  function quizOuts() {
    // a flop or turn where hand A is behind hand B but has some outs
    for (let k = 0; k < 2000; k++) {
      const n = randInt(2) === 0 ? 3 : 4;
      const c = dealN(4 + n);
      const a = c.slice(0, 2), b = c.slice(2, 4), board = c.slice(4);
      const sa = evaluate(toInts(a.concat(board))), sb = evaluate(toInts(b.concat(board)));
      if (sa >= sb) continue;
      const outs = outsAgainst(a, b, board);
      if (outs.length < 2 || outs.length > 15) continue;
      const right = outs.length;
      const opts = new Set([right]);
      for (const d of [-4, -2, -1, 1, 2, 3, 5]) if (right + d > 0) opts.add(right + d);
      const options = [...opts].sort(() => randInt(3) - 1).slice(0, 4);
      if (!options.includes(right)) options[0] = right;
      options.sort((x, y) => x - y);
      const left = n === 3 ? 2 : 1;
      return {
        type: 'outs', a, b, board,
        question: `أنت (أ) متأخر. كم ورقة في الورقة القادمة تجعلك تفوز؟ (أوراق الخصم مكشوفة للتمرين)`,
        options: options.map((o) => ({ id: o, text: String(o) })),
        answer: right,
        explain: `الأوراق: ${outs.map((o) => '{' + o + '}').join('')}. ` + (left === 2
          ? `بقاعدة 4 (بقيت ورقتان): حوالي ${Math.min(100, right * 4)}% أن تفوز عند النهاية؛ الحساب الدقيق ${pct(exactEquity(a, b, board).win)}.`
          : `بقاعدة 2 (بقيت ورقة): حوالي ${right * 2}%؛ الحساب الدقيق ${pct(right / 44)}.`),
      };
    }
    return quizWhoWins();
  }

  function quizPotOdds() {
    for (let k = 0; k < 2000; k++) {
      const c = dealN(8);
      const a = c.slice(0, 2), b = c.slice(2, 4), board = c.slice(4, 8); // turn: exact, one card left
      const eq = exactEquity(a, b, board).equity;
      if (eq < 0.05 || eq > 0.6) continue;
      const pot = 100 * (2 + randInt(9));
      const bet = 50 * (1 + randInt(Math.floor(pot / 50)));
      const potNow = pot + bet;
      const needed = bet / (potNow + bet);
      if (Math.abs(eq - needed) < 0.04) continue;
      const answer = eq > needed ? 'call' : 'fold';
      return {
        type: 'potOdds', a, b, board, pot: potNow, bet,
        question: `في الوعاء ${nf(potNow)} (فيه رهان الخصم ${nf(bet)}). عليك دفع ${nf(bet)}. هل تجاري أو تنسحب؟`,
        options: [{ id: 'call', text: 'جارِ' }, { id: 'fold', text: 'انسحب' }],
        answer,
        explain: `تحتاج ${nf(bet)} ÷ (${nf(potNow)} + ${nf(bet)}) = ${pct(needed)} على الأقل. فرصتك الدقيقة ضد يده ${pct(eq)}، فالصحيح: ${answer === 'call' ? 'جارِ' : 'انسحب'}.`,
      };
    }
    return quizWhoWins();
  }

  function quizStarting() {
    const c = dealN(2);
    const tier = startingTier(c);
    const ids = ['premium', 'strong', 'speculative', 'weak'];
    return {
      type: 'starting', hole: c,
      question: 'حسب دليل المبتدئين في الدرس، ما تصنيف هاتين الورقتين؟',
      options: ids.map((i) => ({ id: i, text: TIER_AR[i] })),
      answer: tier,
      explain: 'التصنيف: ' + TIER_AR[tier] + ' (' + handCode(c) + '). هذا تبسيط شائع للمبتدئين، وليس اللعب الأمثل في كل موقف.',
    };
  }

  const QUIZZES = {
    handName: { title: 'ما اسم اليد؟', make: quizHandName },
    whoWins: { title: 'من يفوز؟', make: quizWhoWins },
    starting: { title: 'تصنيف اليد الأولى', make: quizStarting },
    outs: { title: 'عدّ الأوتات', make: quizOuts },
    potOdds: { title: 'جارِ أو انسحب؟', make: quizPotOdds },
  };

  return {
    randInt, shuffledDeck, pick, CAT_AR, RANK_AR, SUIT_AR, cat10, handNameAr, equityVsRandom, exactEquity,
    outsAgainst, draws, handCode, startingTier, TIER_AR, coach, bot, position, QUIZZES,
  };
});
