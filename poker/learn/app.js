'use strict';
// Poker academy page: lessons, quizzes and a practice table against bots with a coach.
// Everything runs in this browser; nothing is sent anywhere. Play money only.
{
  const E = window.PokerEngine;
  const C = window.makeLearnCore(E);
  const { HoldemHand } = E.engine;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SUIT_CH = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };
  const R_AR = { A: 'آس', K: 'شايب', Q: 'بنت', J: 'ولد', T: '10' };
  const S_AR = { s: 'بستوني', h: 'قلب', d: 'ديناري', c: 'سباتي' };
  const nf = (n) => Number(n).toLocaleString('en-US');
  const su = (s) => `<svg class="su" viewBox="0 0 100 100" aria-hidden="true"><use href="#su-${s}"/></svg>`;
  const chipIcon = (cls) => `<svg class="chipi ${cls || ''}" viewBox="0 0 100 100" aria-hidden="true"><use href="#chip"/></svg>`;

  // ---------- saved state (this browser only) ----------
  const KEY = 'poker_academy_v1';
  const DEF = { done: [], quiz: {}, prefs: { four: true, coach: true, bots: 4, level: 'medium', speed: 'normal' }, game: null, lesson: 'cards' };
  let S;
  try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { S = Object.assign({}, DEF); }
  S.prefs = Object.assign({}, DEF.prefs, S.prefs || {});
  if (window.claude && window.claude.hot && window.claude.hot.data && window.claude.hot.data.S) S = Object.assign(S, window.claude.hot.data.S);
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) { /* storage may be unavailable */ }
  }
  if (window.claude && window.claude.hot) window.claude.hot.snapshot(() => ({ S }));

  // ---------- cards ----------
  function card(c, cls) {
    if (!c) return `<span class="c back ${cls || ''}" role="img" aria-label="ورقة مقلوبة"></span>`;
    const r = c[0] === 'T' ? '10' : c[0];
    const s = c[1];
    const face = 'JQK'.includes(c[0]);
    const center = face ? `<span class="ctr face"><b>${c[0]}</b>${su(s)}</span>` : `<span class="ctr${c[0] === 'A' ? ' ace' : ''}">${su(s)}</span>`;
    return `<span class="c s-${s} ${cls || ''}" role="img" aria-label="${R_AR[c[0]] || c[0]} ${S_AR[s]}">`
      + `<span class="ix"><b>${r}</b>${su(s)}</span>${center}<span class="ix br" aria-hidden="true"><b>${r}</b>${su(s)}</span></span>`;
  }
  const cardRow = (cs, cls) => `<span class="row-c" dir="ltr">${cs.map((c) => card(c, cls)).join('')}</span>`;
  function richText(t) {
    // {As} tokens become small cards; suit characters become drawn symbols; the rest is escaped text
    return esc(t)
      .replace(/\{([2-9TJQKA][shdc])\}/g, (_, c) => card(c, 'mini'))
      .replace(/[♠♥♦♣]/g, (ch) => `<span class="ins s-${SUIT_CH[ch]}">${su(SUIT_CH[ch])}</span>`);
  }
  function applyPrefs() {
    document.documentElement.classList.toggle('four', !!S.prefs.four);
  }

  // ---------- navigation ----------
  const VIEWS = ['lessons', 'quiz', 'practice', 'prefs'];
  function route() {
    let v = location.hash.replace('#', '');
    if (!VIEWS.includes(v)) v = 'lessons';
    for (const x of VIEWS) $('v-' + x).hidden = x !== v;
    for (const a of document.querySelectorAll('nav a')) a.setAttribute('aria-current', a.getAttribute('href') === '#' + v ? 'page' : 'false');
    if (v === 'lessons') renderLessons();
    if (v === 'quiz') renderQuiz();
    if (v === 'practice') renderTable();
    if (v === 'prefs') renderPrefs();
  }

  // ---------- lessons ----------
  function renderLessons() {
    const L = window.LESSONS;
    const cur = L.find((l) => l.id === S.lesson) || L[0];
    $('lesson-list').innerHTML = L.map((l, i) => `<button type="button" class="ll${l.id === cur.id ? ' on' : ''}" data-l="${l.id}">
      <span class="num">${i + 1}</span><span>${esc(l.title)}</span>${S.done.includes(l.id) ? '<span class="ok" aria-label="مكتمل">✓</span>' : ''}</button>`).join('');
    $('progress-bar').style.width = Math.round((100 * S.done.length) / L.length) + '%';
    $('progress-text').textContent = `أكملت ${S.done.length} من ${L.length} دروس`;
    const idx = L.indexOf(cur);
    $('lesson').innerHTML = `<h2>${idx + 1}. ${esc(cur.title)}</h2>` + cur.blocks.map(block).join('') +
      `<div class="lnav">${idx > 0 ? `<button type="button" data-go="${L[idx - 1].id}">→ السابق</button>` : '<span></span>'}
       <button type="button" class="primary" data-finish="${cur.id}">${idx < L.length - 1 ? 'فهمت، الدرس التالي ←' : 'فهمت، انتهت الدروس'}</button></div>`;
  }
  function block(b) {
    if (b.p) return `<p>${richText(b.p)}</p>`;
    if (b.tip) return `<p class="tip">${richText(b.tip)}</p>`;
    if (b.cards) return `<figure>${cardRow(b.cards)}<figcaption>${richText(b.caption || '')}</figcaption></figure>`;
    if (b.steps) return `<ol class="steps">${b.steps.map((s) => `<li>${richText(s)}</li>`).join('')}</ol>`;
    if (b.ranks) {
      return `<ol class="ranks">${window.RANK_TABLE.map((r) => `<li><div class="rn"><b>${esc(r.name)}</b><span>${esc(r.note)}</span></div>${cardRow(r.cards, 'sm')}<span class="fq">${esc(r.freq)}</span></li>`).join('')}</ol>`;
    }
    if (b.quiz) return `<p><button type="button" class="try" data-quiz="${b.quiz}">جرّب تمرين: ${esc(C.QUIZZES[b.quiz].title)}</button></p>`;
    return '';
  }

  // ---------- quizzes ----------
  let quizType = 'handName';
  let Q = null;
  let answered = false;
  function renderQuiz() {
    $('quiz-tabs').innerHTML = Object.entries(C.QUIZZES).map(([k, q]) => {
      const sc = S.quiz[k] || { r: 0, t: 0 };
      return `<button type="button" data-qt="${k}" class="${k === quizType ? 'on' : ''}">${esc(q.title)}<small>${sc.t ? sc.r + '/' + sc.t : 'جديد'}</small></button>`;
    }).join('');
    if (!Q || Q.type !== quizType) newQuestion();
    else drawQuestion();
  }
  function newQuestion() {
    Q = C.QUIZZES[quizType].make();
    answered = false;
    drawQuestion();
  }
  function drawQuestion() {
    let cards = '';
    if (Q.hole) cards += `<figure>${cardRow(Q.hole)}<figcaption>ورقتاك</figcaption></figure>`;
    if (Q.a) cards += `<figure>${cardRow(Q.a)}<figcaption>${Q.type === 'whoWins' ? 'اللاعب أ' : 'أنت (أ)'}</figcaption></figure><figure>${cardRow(Q.b)}<figcaption>${Q.type === 'whoWins' ? 'اللاعب ب' : 'الخصم (ب)'}</figcaption></figure>`;
    if (Q.board) cards += `<figure class="board">${cardRow(Q.board)}<figcaption>الطاولة</figcaption></figure>`;
    $('quiz-box').innerHTML = `<p class="qq">${esc(Q.question)}</p><div class="qcards">${cards}</div>
      <div class="opts">${Q.options.map((o) => `<button type="button" data-ans="${esc(o.id)}">${esc(o.text)}</button>`).join('')}</div>
      <div id="quiz-fb" class="fb" role="status"></div>`;
  }
  function answer(id) {
    if (answered) return;
    answered = true;
    const right = String(id) === String(Q.answer);
    const sc = S.quiz[Q.type] || { r: 0, t: 0 };
    sc.t++;
    if (right) sc.r++;
    S.quiz[Q.type] = sc;
    save();
    for (const b of document.querySelectorAll('[data-ans]')) {
      b.disabled = true;
      if (b.dataset.ans === String(Q.answer)) b.classList.add('right');
      else if (b.dataset.ans === String(id)) b.classList.add('wrong');
    }
    $('quiz-fb').innerHTML = `<p class="${right ? 'good' : 'bad'}">${right ? 'صحيح' : 'خطأ'}</p><p>${richText(Q.explain)}</p>
      <button type="button" class="primary" id="next-q">سؤال جديد</button>`;
    renderQuizTabsOnly();
  }
  function renderQuizTabsOnly() {
    for (const b of document.querySelectorAll('[data-qt]')) {
      const sc = S.quiz[b.dataset.qt] || { r: 0, t: 0 };
      b.querySelector('small').textContent = sc.t ? sc.r + '/' + sc.t : 'جديد';
    }
  }

  // ---------- practice table ----------
  const BOT_NAMES = ['سالم', 'نورة', 'فهد', 'ريم', 'خالد', 'منى', 'ناصر', 'هند'];
  const DELAY = { slow: 1400, normal: 800, fast: 300 };
  const START = 2000, SB = 10, BB = 20;
  let G = null;
  let timer = null;
  let advice = null;
  let adviceKey = '';

  function newGame() {
    const n = Math.max(1, Math.min(5, S.prefs.bots | 0));
    G = {
      seats: [{ name: 'أنت', stack: START, you: true }].concat(BOT_NAMES.slice(0, n).map((nm) => ({ name: nm, stack: START }))),
      button: 0, handNo: 0, hand: null, log: [], review: [], result: null,
      stats: { hands: 0, net: 0, decisions: 0, followed: 0 },
    };
    S.game = { seats: G.seats.map((s) => ({ name: s.name, stack: s.stack, you: !!s.you })), stats: G.stats, handNo: 0 };
    save();
  }
  function restoreGame() {
    if (!S.game || !Array.isArray(S.game.seats)) return newGame();
    G = { seats: S.game.seats.map((s) => Object.assign({}, s)), button: 0, handNo: S.game.handNo || 0, hand: null, log: [], review: [], result: null, stats: Object.assign({ hands: 0, net: 0, decisions: 0, followed: 0 }, S.game.stats) };
  }
  function persistGame() {
    S.game = { seats: G.seats.map((s) => ({ name: s.name, stack: s.stack, you: !!s.you })), stats: G.stats, handNo: G.handNo };
    save();
  }

  function startHand() {
    clearTimeout(timer);
    const notes = [];
    G.seats.forEach((s, i) => {
      if (!s.you && s.stack <= 0) { s.stack = START; notes.push(`${s.name} أعاد الشراء بـ ${START}`); }
      void i;
    });
    if (G.seats[0].stack <= 0) { G.needRebuy = true; renderTable(); return; }
    const live = G.seats.map((s, i) => ({ i, s })).filter((x) => x.s.stack > 0);
    let b = G.button;
    for (let k = 0; k < G.seats.length; k++) { b = (b + 1) % G.seats.length; if (G.seats[b].stack > 0) break; }
    G.button = b;
    G.hand = new HoldemHand({
      players: live.map((x) => ({ seat: x.i, stack: x.s.stack })),
      buttonSeat: b, smallBlind: SB, bigBlind: BB, deck: C.shuffledDeck(), handId: String(++G.handNo),
    });
    G.startStacks = G.seats.map((s) => s.stack);
    G.log = notes.slice();
    G.review = [];
    G.result = null;
    G.logged = 0;
    step();
  }

  function step() {
    const h = G.hand;
    syncLog();
    if (h.complete) return finishHand();
    const seat = h.toActSeat;
    if (seat === 0) { renderTable(); return; }
    renderTable();
    timer = setTimeout(() => {
      const view = h.viewFor(seat); // a bot sees only its own cards
      let a;
      try { a = C.bot(view, S.prefs.level); h.act(seat, a); } catch (_) { h.autoAction(seat, 'error'); }
      step();
    }, DELAY[S.prefs.speed] || 800);
  }

  function describe(e) {
    const nm = G.seats[e.seat] ? G.seats[e.seat].name : '';
    switch (e.type) {
      case 'sb': return `${nm} يضع الرهان الصغير ${nf(e.amount)}`;
      case 'bb': return `${nm} يضع الرهان الكبير ${nf(e.amount)}`;
      case 'ante': return `${nm} يضع ${e.amount}`;
      case 'deal': return { flop: 'الفلوب', turn: 'التيرن', river: 'الريفر' }[e.street] + ': ' + e.cards.join(' ');
      case 'fold': return `${nm} انسحب`;
      case 'check': return `${nm} مرّر`;
      case 'call': return `${nm} جارى ${nf(e.amount)}${e.allIn ? ' (كل رقائقه)' : ''}`;
      case 'bet': return `${nm} راهن ${nf(e.to)}${e.allIn ? ' (كل رقائقه)' : ''}`;
      case 'raise': return `${nm} رفع إلى ${nf(e.to)}${e.allIn ? ' (كل رقائقه)' : ''}`;
      case 'uncalled': return `رجع ${nf(e.amount)} إلى ${nm} (لم يجاره أحد)`;
      default: return nm + ' ' + e.type;
    }
  }
  function syncLog() {
    const L = G.hand.log;
    for (; G.logged < L.length; G.logged++) G.log.push(describe(L[G.logged]));
  }

  function finishHand() {
    const r = G.hand.result;
    for (const p of r.players) G.seats[p.seat].stack = p.end;
    const me = r.players.find((p) => p.seat === 0);
    G.stats.hands++;
    G.stats.net += me ? me.net : 0;
    const lines = [];
    for (const pot of r.pots) {
      const w = pot.winners.map((x) => `${G.seats[x.seat].name} (+${nf(x.amount)})`).join(' و ');
      lines.push(`${r.pots.length > 1 ? 'وعاء ' + nf(pot.amount) + ': ' : ''}${w}${pot.hand ? ' بـ' + C.handNameAr(r.showdown.find((s) => s.seat === pot.winners[0].seat).cards.concat(r.board)) : ''}`);
    }
    G.result = { lines, showdown: r.showdown, net: me ? me.net : 0, uncontested: r.uncontested };
    persistGame();
    renderTable();
  }

  function myAction(a) {
    const h = G.hand;
    if (!h || h.complete || h.toActSeat !== 0) return;
    const sugg = advice && adviceKey === keyOf() ? advice : null;
    try {
      const e = h.act(0, a);
      if (sugg) {
        const same = kind(sugg.action.type) === kind(e.type);
        G.stats.decisions++;
        if (same) G.stats.followed++;
        G.review.push({ street: e.street, you: describe(e).replace('أنت ', ''), coach: sugg.label, same });
      }
      $('act-err').textContent = '';
      advice = null;
      step();
    } catch (err) {
      $('act-err').textContent = 'غير مسموح: ' + err.message;
    }
  }
  const kind = (t) => (t === 'raise' || t === 'bet' || t === 'allin' ? 'raise' : t === 'call' ? 'call' : t);
  const keyOf = () => (G && G.hand ? G.hand.handId + ':' + G.hand.log.length : '');

  function seatPos(k, n) {
    const a = Math.PI / 2 + (2 * Math.PI * k) / n;
    return { x: 50 + 41 * Math.cos(a), y: 50 + 40 * Math.sin(a) };
  }

  function renderTable() {
    if (!G) restoreGame();
    const box = $('table');
    if (!G.hand && !G.needRebuy) {
      box.innerHTML = `<div class="felt idle"><div class="mid"><p>طاولة تدريب: أنت و${G.seats.length - 1} لاعبين آليين. الرهانات ${SB}/${BB}، وكل لاعب يبدأ بـ ${nf(START)} رقاقة وهمية.</p>
        <button type="button" class="primary" id="deal">وزّع أول يد</button></div></div>`;
      $('actions').innerHTML = '';
      $('coach').hidden = true;
      $('hand-log').innerHTML = '';
      renderStats();
      return;
    }
    if (G.needRebuy) {
      box.innerHTML = `<div class="felt idle"><div class="mid"><p>انتهت رقائقك. لا بأس، هذه رقائق وهمية للتعلم.</p><button type="button" class="primary" id="rebuy">ابدأ من جديد بـ ${nf(START)}</button></div></div>`;
      $('actions').innerHTML = '';
      $('coach').hidden = true;
      return;
    }
    const h = G.hand;
    const v = h.viewFor(0);
    const n = G.seats.length;
    const reveal = h.complete && G.result ? new Map(G.result.showdown.map((s) => [s.seat, s.cards])) : new Map();
    const seats = G.seats.map((s, i) => {
      const p = v.players.find((q) => q.seat === i);
      const pos = seatPos(i, n);
      const turn = h.toActSeat === i;
      let cards = '';
      if (p && p.hasCards) cards = cardRow(i === 0 ? v.myCards : (reveal.get(i) || [null, null]), 'sm');
      const st = !p ? 'خارج اليد' : p.folded ? 'انسحب' : p.allIn ? 'كل رقائقه' : '';
      return `<div class="seat${turn ? ' turn' : ''}${p && p.folded ? ' folded' : ''}${i === 0 ? ' you' : ''}${pos.y < 45 ? ' up' : ''}" style="left:${pos.x}%;top:${pos.y}%">
        ${cards}<div class="sb">${v.buttonSeat === i ? '<span class="dealer" title="الموزّع">D</span>' : ''}<span class="av" aria-hidden="true">${esc(s.name[0])}</span>
        <span class="who"><b>${esc(s.name)}</b><span class="stk">${nf(p ? p.stack : s.stack)}</span></span></div>
        ${st ? `<small class="tag">${st}</small>` : ''}
        ${p && p.bet ? `<span class="bet">${chipIcon()}${nf(p.bet)}</span>` : ''}</div>`;
    }).join('');
    const board = [0, 1, 2, 3, 4].map((k) => (v.board[k] ? card(v.board[k]) : '<span class="c ph"></span>')).join('');
    const res = h.complete && G.result ? `<div class="res">${G.result.lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p class="${G.result.net >= 0 ? 'good' : 'bad'}">نتيجتك في هذه اليد: <b class="n">${G.result.net > 0 ? '+' : ''}${nf(G.result.net)}</b></p></div>` : '';
    box.innerHTML = `<div class="felt"><div class="mid"><div class="street">${{ preflop: 'قبل الفلوب', flop: 'الفلوب', turn: 'التيرن', river: 'الريفر', complete: 'انتهت اليد' }[v.street]}</div>
      <div class="board" dir="ltr">${board}</div><div class="pot">${chipIcon('a')}${chipIcon('b')}<span>الوعاء <b>${nf(v.pot)}</b></span></div></div>${seats}</div>`;
    G.resHtml = res;
    renderActions(v);
    renderCoach(v);
    $('hand-log').innerHTML = G.log.map((l) => `<li>${esc(l)}</li>`).join('');
    renderStats();
  }

  function renderActions(v) {
    const h = G.hand;
    const el = $('actions');
    if (h.complete) {
      const rv = G.review.length ? `<div class="review"><h3>مراجعة قراراتك</h3><ul>${G.review.map((r) => `<li class="${r.same ? 'good' : 'bad'}">${esc({ preflop: 'قبل الفلوب', flop: 'الفلوب', turn: 'التيرن', river: 'الريفر' }[r.street] || '')}: أنت ${esc(r.you)} · المدرب: ${esc(r.coach)} ${r.same ? '✓' : '✗'}</li>`).join('')}</ul></div>` : '';
      el.innerHTML = `${G.resHtml || ''}<button type="button" class="primary big" id="next-hand">اليد التالية</button>${rv}`;
      return;
    }
    const L = v.legal;
    if (!L) { el.innerHTML = `<p class="wait">ينتظر ${esc(G.seats[h.toActSeat].name)}…</p>`; return; }
    const potAfter = v.pot + (L.call || 0);
    const presets = L.raise ? [['نصف الوعاء', 0.5], ['ثلاثة أرباع', 0.75], ['الوعاء', 1]].map(([t, f]) => {
      const to = Math.max(L.raise.min, Math.min(L.raise.max, L.currentBet + Math.round(potAfter * f)));
      return `<button type="button" data-to="${to}">${t}<span class="n">${nf(to)}</span></button>`;
    }).join('') + `<button type="button" data-allin="1">كل رقائقك<span class="n">${nf(L.raise.max)}</span></button>` : '';
    el.innerHTML = `<div class="abtns">
        <button type="button" class="fold" data-a="fold">انسحب</button>
        <button type="button" class="call" data-a="${L.check ? 'check' : 'call'}">${L.check ? 'مرّر' : 'جارِ <span class="n">' + nf(L.call) + '</span>'}</button>
        ${L.raise ? `<button type="button" class="raise" data-a="raise">${L.raiseKind === 'bet' ? 'راهن' : 'ارفع'}</button>` : ''}
      </div>
      ${L.raise ? `<div class="rz" id="rz" hidden><div class="pre">${presets}</div>
        <label for="rz-amt">ارفع إلى (أقل مبلغ ${nf(L.raise.min)}، والأقصى ${nf(L.raise.max)})</label>
        <div class="rzrow"><input id="rz-amt" type="number" inputmode="numeric" min="${L.raise.min}" max="${L.raise.max}" value="${L.raise.min}">
        <button type="button" class="primary" id="rz-go">تأكيد</button></div></div>` : ''}
      <p id="act-err" class="bad" role="alert"></p>`;
  }

  function renderCoach(v) {
    const box = $('coach');
    if (!S.prefs.coach || !v.legal) { box.hidden = true; return; }
    box.hidden = false;
    const key = keyOf();
    if (adviceKey !== key || !advice) {
      adviceKey = key;
      advice = null;
      box.innerHTML = '<p class="wait">المدرب يحسب…</p>';
      setTimeout(() => {
        if (keyOf() !== key) return;
        advice = C.coach(G.hand.viewFor(0));
        drawAdvice();
      }, 30);
    } else drawAdvice();
  }
  function drawAdvice() {
    const a = advice;
    $('coach').innerHTML = `<h3>المدرب يقترح: <span class="sug">${esc(a.label)}</span></h3>
      <div class="meter" aria-label="قوة يدك"><span style="width:${Math.round(a.equity * 100)}%"></span>${a.needed ? `<i style="left:${Math.round(a.needed * 100)}%" title="المطلوب"></i>` : ''}</div>
      <p class="small">الشريط: قوة يدك، والخط الأحمر: الحد الأدنى المطلوب لتستحق المجاراة.</p>
      <ul>${a.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <p class="small">المدرب لا يرى أوراق الآخرين: يحسب فرصتك ضد أيدٍ عشوائية بمحاكاة 1500 يد. هو نموذج مبسّط للتعلم، وليس لعباً مثالياً.</p>`;
  }

  function renderStats() {
    const st = G.stats;
    $('pstats').innerHTML = `<span>الأيدي <b>${nf(st.hands)}</b></span><span>رصيدك <b>${nf(G.seats[0].stack)}</b></span>
      <span>الربح/الخسارة <b class="${st.net >= 0 ? 'good' : 'bad'}">${st.net > 0 ? '+' : ''}${nf(st.net)}</b></span>
      <span>اتفقت مع المدرب <b>${st.decisions ? Math.round((100 * st.followed) / st.decisions) + '%' : '–'}</b></span>`;
  }

  // ---------- preferences ----------
  function renderPrefs() {
    $('p-four').checked = !!S.prefs.four;
    $('p-coach').checked = !!S.prefs.coach;
    $('p-bots').value = String(S.prefs.bots);
    $('p-level').value = S.prefs.level;
    $('p-speed').value = S.prefs.speed;
    $('p-sample').innerHTML = cardRow(['As', 'Kh', 'Qd', 'Jc']);
  }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.l) { S.lesson = t.dataset.l; save(); renderLessons(); $('lesson').scrollIntoView({ block: 'start' }); }
    else if (t.dataset.go) { S.lesson = t.dataset.go; save(); renderLessons(); $('lesson').scrollIntoView({ block: 'start' }); }
    else if (t.dataset.finish) {
      if (!S.done.includes(t.dataset.finish)) S.done.push(t.dataset.finish);
      const L = window.LESSONS;
      const i = L.findIndex((l) => l.id === t.dataset.finish);
      if (i < L.length - 1) S.lesson = L[i + 1].id;
      save();
      if (i === L.length - 1) location.hash = 'practice'; else { renderLessons(); $('lesson').scrollIntoView({ block: 'start' }); }
    } else if (t.dataset.quiz) { quizType = t.dataset.quiz; Q = null; location.hash = 'quiz'; }
    else if (t.dataset.qt) { quizType = t.dataset.qt; Q = null; renderQuiz(); }
    else if (t.dataset.ans !== undefined) answer(t.dataset.ans);
    else if (t.id === 'next-q') newQuestion();
    else if (t.id === 'deal' || t.id === 'next-hand') startHand();
    else if (t.id === 'rebuy') { G.seats[0].stack = START; G.needRebuy = false; persistGame(); startHand(); }
    else if (t.dataset.a) {
      const a = t.dataset.a;
      if (a === 'raise') { const rz = $('rz'); rz.hidden = !rz.hidden; return; }
      myAction({ type: a });
    } else if (t.dataset.to) myAction({ type: G.hand.legal().raiseKind, amount: Number(t.dataset.to) });
    else if (t.dataset.allin) myAction({ type: 'allin' });
    else if (t.id === 'rz-go') {
      const L = G.hand.legal();
      const amt = Math.round(Number($('rz-amt').value));
      myAction(amt >= L.raise.max ? { type: 'allin' } : { type: L.raiseKind, amount: amt });
    } else if (t.id === 'new-game') {
      clearTimeout(timer);
      newGame();
      renderTable();
    } else if (t.id === 'reset-progress') {
      S.done = []; S.quiz = {}; save(); $('reset-note').textContent = 'تم مسح تقدّم الدروس والاختبارات.';
    }
  });
  document.addEventListener('change', (e) => {
    const id = e.target.id;
    if (!id.startsWith('p-')) return;
    S.prefs.four = $('p-four').checked;
    S.prefs.coach = $('p-coach').checked;
    S.prefs.bots = Number($('p-bots').value);
    S.prefs.level = $('p-level').value;
    S.prefs.speed = $('p-speed').value;
    save();
    applyPrefs();
    renderPrefs();
    if (id === 'p-bots') $('bots-note').textContent = 'سيُطبَّق عدد اللاعبين عند بدء طاولة جديدة (زر "طاولة جديدة" في صفحة التدريب).';
  });
  window.addEventListener('hashchange', route);
  applyPrefs();
  restoreGame();
  route();
  window.__academy = { C, get G() { return G; } };
}
