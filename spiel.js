// Wortwerk – Oberfläche
(async function () {
  'use strict';
  const E = window.Engine;
  const $ = id => document.getElementById(id);
  const SPEICHER = 'wortwerk.spiel', EIGENE = 'wortwerk.eigene', META = 'wortwerk.meldungen';
  const LABEL = { W3: '3×W', W2: '2×W', B3: '3×B', B2: '2×B' };
  const NAME = ['Du', 'Computer'];

  // ---------- Wörterbuch laden ----------
  async function entpacke(b64) {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const strom = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(strom).arrayBuffer();
  }
  let dawg, lex, cpuDawg;   // cpuDawg: nur „sichere“ Wörter – die legen Computer und Tipp
  try {
    dawg = new E.Dawg(new Uint32Array(await entpacke(window.WORT_DAWG.b64)), window.WORT_DAWG.root);
    cpuDawg = window.WORT_DAWG.sb64 ? dawg.nurSicher(new Uint8Array(await entpacke(window.WORT_DAWG.sb64))) : dawg;
    lex = new E.Lexikon(dawg);
    const liste = JSON.parse(localStorage.getItem(EIGENE) || '[]');
    lex.custom = new Set(liste.filter(w => w[0] !== '-'));
    lex.blocked = new Set(liste.filter(w => w[0] === '-').map(w => w.slice(1)));
    // Was inzwischen fest in der Wortliste steht bzw. fehlt, ist erledigt und fällt aus den Rückmeldungen
    const fest = w => { const a = E.toIdx(w); return !!a && dawg.hasIdx(a); };
    for (const w of [...lex.custom]) if (fest(w)) lex.custom.delete(w);
    for (const w of [...lex.blocked]) if (!fest(w)) lex.blocked.delete(w);
  } catch (e) {
    $('laden').textContent = 'Das Wörterbuch konnte nicht geladen werden: ' + e.message +
      ' (Bitte einen aktuellen Browser wie Edge, Chrome oder Firefox verwenden.)';
    return;
  }
  $('laden').remove();
  document.querySelector('main').hidden = false;
  $('listenStand').textContent = `Stand: ${window.WORT_DAWG.count.toLocaleString('de-DE')} Wortformen.`;

  // ---------- Zustand ----------
  let g = laden() || E.newGame('mittel');
  if (!g.regeln) g.regeln = { jokerTausch: true };   // ältere Spielstände
  E.setMuster(g.muster || 1);                         // ältere Spielstände behalten ihr erstes Feldmuster
  let offen = [];          // vorläufig gelegte Steine: {r, c, L, j, ri}
  let gewaehlt = null;     // Index im Bänkchen
  let tauschModus = false, tauschWahl = new Set();
  let denkt = false;
  // Zwei Spieler am selben Gerät: g.modus = 'zwei'; am Zug ist dann immer ein Mensch (g.turn = 0 oder 1).
  // verdeckt: nach jedem Zug wird die Bank zugedeckt, bis der nächste Spieler sie aufdeckt (Gerät übergeben).
  const zwei = () => g.modus === 'zwei';
  const ich = () => zwei() ? g.turn : 0;
  const menschAmZug = () => !g.over && (zwei() || g.turn === 0);
  const namen = () => zwei() ? (g.namen || ['Spieler 1', 'Spieler 2']) : NAME;
  let verdeckt = zwei();

  function laden() { try { const s = JSON.parse(localStorage.getItem(SPEICHER)); return s && s.board ? s : null; } catch { return null; } }
  function speichern() { localStorage.setItem(SPEICHER, JSON.stringify(g)); }

  // ---------- Darstellung ----------
  const brett = $('brett');
  const felder = [];
  for (let i = 0; i < E.SIZE * E.SIZE; i++) {
    const d = document.createElement('div');
    d.className = 'feld';
    d.dataset.i = i;
    d.addEventListener('click', () => feldKlick(i));
    d.addEventListener('dragover', ev => ev.preventDefault());
    d.addEventListener('drop', ev => {
      ev.preventDefault();
      const daten = ev.dataTransfer.getData('text/plain');
      if (daten.startsWith('b:')) { brettVerschieben(+daten.slice(2), i); return; }
      gewaehlt = +daten; feldKlick(i);
    });
    // vorläufig gelegten Stein vom Brett wegziehen
    d.addEventListener('dragstart', ev => ev.dataTransfer.setData('text/plain', 'b:' + i));
    brett.appendChild(d);
    felder.push(d);
  }

  function steinHTML(L, j, extra) {
    const buchst = L === E.JOKER ? '' : E.ALPHA[L];
    const wert = j || L === E.JOKER ? 0 : E.VAL[L];
    return `<div class="stein${j ? ' joker' : ''}${extra || ''}">${buchst}<small>${wert}</small></div>`;
  }

  function zeichne() {
    const zuletzt = new Set(g.zuletzt || []);
    const offenMap = new Map(offen.map(p => [p.r * E.SIZE + p.c, p]));
    const tauschbar = new Set(menschAmZug() && !denkt && !verdeckt
      ? E.jokerTauschMoeglich(g, ich()).filter(i => freierStein(g.board[i].L) >= 0) : []);
    for (let i = 0; i < felder.length; i++) {
      const d = felder[i], t = g.board[i], o = offenMap.get(i), pr = E.PREMIUM[i];
      d.className = 'feld' + (pr ? ' ' + pr : '') + (i === E.CENTER * E.SIZE + E.CENTER ? ' start' : '');
      if (t) d.innerHTML = steinHTML(t.L, t.j, (zuletzt.has(i) ? ' zuletzt' : '') + (tauschbar.has(i) ? ' tauschbar' : ''));
      else if (o) { d.innerHTML = steinHTML(o.L, o.j, ' neu'); d.firstChild.draggable = true; }
      else d.innerHTML = i === E.CENTER * E.SIZE + E.CENTER ? '★' : (LABEL[pr] || '');
    }
    // Bänkchen
    const bank = $('baenkchen');
    bank.innerHTML = '';
    if (verdeckt && !g.over) {
      const b = document.createElement('button');
      b.className = 'haupt'; b.textContent = `${namen()[g.turn]}: Steine zeigen`;
      b.addEventListener('click', () => { verdeckt = false; meldung(''); zeichne(); });
      bank.appendChild(b);
    }
    const belegt = new Set(offen.map(p => p.ri));
    if (!verdeckt || g.over) g.racks[ich()].forEach((t, ri) => {
      if (belegt.has(ri)) return;
      const w = document.createElement('div');
      w.innerHTML = steinHTML(t, false, (gewaehlt === ri ? ' gewaehlt' : '') + (tauschWahl.has(ri) ? ' tausch' : ''));
      const s = w.firstChild;
      s.draggable = !tauschModus;
      s.dataset.ri = ri;
      s.addEventListener('dragstart', ev => ev.dataTransfer.setData('text/plain', ri));
      s.addEventListener('dragover', ev => ev.preventDefault());
      s.addEventListener('drop', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const daten = ev.dataTransfer.getData('text/plain');
        if (daten.startsWith('b:')) { zurueckAufBank(+daten.slice(2)); return; }
        const von = +daten;
        const rechts = ev.offsetX > s.offsetWidth / 2;
        steinVerschieben(von, ri + (rechts ? 1 : 0));
      });
      s.addEventListener('click', () => bankKlick(ri));
      bank.appendChild(s);
    });
    // Stand
    const st = $('stand');
    st.innerHTML = namen().map((n, p) => `<span class="${!g.over && g.turn === p ? 'am-zug' : ''}">${n}</span><span>${g.scores[p]}</span>`).join('');
    $('beutel').textContent = `Im Beutel: ${g.bag.length} Steine · ` + (zwei() ? 'Zwei Spieler am Gerät' : `Computer: ${stufeName(g.level)}`) +
      (g.regeln.jokerTausch !== false ? ' · Joker-Tausch erlaubt' : '');
    // Verlauf
    $('protokoll').innerHTML = g.log.slice().reverse().map(protokollZeile).join('');
    // Knöpfe
    const meinZug = menschAmZug() && !denkt && !verdeckt;
    $('bLegen').disabled = !meinZug || tauschModus || !offen.length;
    $('bZurueck').disabled = !offen.length;
    $('bMischen').disabled = !meinZug || tauschModus;
    $('bTauschen').disabled = !meinZug || g.bag.length < 7 || offen.length > 0;
    $('bTauschen').textContent = tauschModus ? (tauschWahl.size ? `${tauschWahl.size} tauschen` : 'Abbrechen') : 'Tauschen';
    $('bPassen').disabled = !meinZug || tauschModus;
    $('bTipp').disabled = !meinZug || tauschModus;
    $('eigeneZahl').textContent = lex.custom.size + lex.blocked.size ? `(${lex.custom.size} aufgenommen, ${lex.blocked.size} gesperrt)` : '';
    vorschau();
  }

  function stufeName(s) { return { leicht: 'leicht', mittel: 'mittel', stark: 'stark' }[s] || s; }

  function protokollZeile(e) {
    if (e.art === 'ende') return `<li><b>Spielende.</b> Reststeine: Du −${e.rest[0]}, Computer −${e.rest[1]}</li>`;
    const wer = namen()[e.p];
    if (e.art === 'legt') return `<li><b>${wer}:</b> ${e.words.join(', ')}${e.bingo ? ', +50 alle Steine' : ''} = <b>${e.total}</b></li>`;
    if (e.art === 'tauscht') return `<li><b>${wer}</b> tauscht ${e.n} Steine</li>`;
    if (e.art === 'joker') return `<li><b>${wer}</b> holt Joker (${E.ALPHA[e.L]}) vom Brett, legt echtes ${E.ALPHA[e.L]} hin</li>`;
    return `<li><b>${wer}</b> passt</li>`;
  }

  // Bedeutung im Duden nachschlagen (braucht Internet). Die Duden-Suche findet auch gebeugte Formen
  // (ACIDS → Acid, GETOURTE → touren) und ist von Groß-/Kleinschreibung unabhängig.
  function nachschlagen(w) {
    window.open('https://www.duden.de/suchen/dudenonline/' + encodeURIComponent(w.toLowerCase()), '_blank', 'noopener');
  }

  function meldung(text, fehler, knoepfe) {
    const m = $('meldung');
    m.className = fehler ? 'fehler' : '';
    m.innerHTML = text;
    if (knoepfe) {
      const k = document.createElement('div'); k.className = 'knoepfe';
      for (const [t, f, haupt] of knoepfe) {
        const b = document.createElement('button'); b.textContent = t; if (haupt) b.className = 'haupt';
        b.addEventListener('click', f); k.appendChild(b);
      }
      m.appendChild(k);
    }
  }

  function vorschau() {
    const v = $('vorschau');
    if (!offen.length) { v.textContent = ''; return; }
    const chk = E.checkShape(g.board, offen);
    if (chk.err) { v.textContent = ''; return; }
    const teile = chk.res.words.map(w => lex.has(w.str) ? `${w.str} ${w.score}` : `<span style="color:#a2341f">${w.str}?</span>`);
    v.innerHTML = 'Vorschau: ' + teile.join(', ') + (chk.res.bingo ? ', +50' : '') + ` = <b>${chk.res.total}</b>`;
  }

  // ---------- Bedienung ----------
  // Stein im Bänkchen von Position „von“ vor Position „vor“ setzen (vor = Länge: ans Ende)
  function steinVerschieben(von, vor) {
    const r = g.racks[ich()];
    if (!(von >= 0 && von < r.length) || offen.some(p => p.ri === von)) return;
    if (von < vor) vor--;
    if (vor === von) return;
    const idx = r.map((_, i) => i);
    const [t] = r.splice(von, 1); r.splice(vor, 0, t);
    const [k] = idx.splice(von, 1); idx.splice(vor, 0, k);
    const neu = []; idx.forEach((alt, pos) => { neu[alt] = pos; });
    offen.forEach(p => { p.ri = neu[p.ri]; });
    if (gewaehlt !== null) gewaehlt = neu[gewaehlt];
    tauschWahl = new Set([...tauschWahl].map(i => neu[i]));
    speichern();
    zeichne();
  }

  // Bänkchen als Ganzes: Ablegen in freien Bereich = ans Ende
  $('baenkchen').addEventListener('dragover', ev => ev.preventDefault());
  $('baenkchen').addEventListener('drop', ev => {
    ev.preventDefault();
    const daten = ev.dataTransfer.getData('text/plain');
    if (daten.startsWith('b:')) { zurueckAufBank(+daten.slice(2)); return; }
    steinVerschieben(+daten, g.racks[ich()].length);
  });

  // Vorläufig gelegten Stein von Feld „von“ auf Feld „nach“ ziehen (auf anderen gelegten Stein: Plätze tauschen)
  function brettVerschieben(von, nach) {
    if (von === nach || g.board[nach]) return;
    const pos = i => offen.find(p => p.r * E.SIZE + p.c === i);
    const a = pos(von), b = pos(nach);
    if (!a) return;
    if (b) { b.r = a.r; b.c = a.c; }
    a.r = Math.floor(nach / E.SIZE); a.c = nach % E.SIZE;
    meldung('');
    zeichne();
  }

  function zurueckAufBank(feld) {
    const k = offen.findIndex(p => p.r * E.SIZE + p.c === feld);
    if (k >= 0) { offen.splice(k, 1); meldung(''); zeichne(); }
  }

  // ---------- Ziehen mit dem Finger (Handy, Tablet) ----------
  // Die Maus nutzt das Drag-and-drop des Browsers; Finger und Stift werden hier nachgebildet.
  // Der gezogene Stein schwebt über dem Finger; abgelegt wird dort, wo der Stein zu sehen ist.
  let zug = null, klickSperre = 0;
  const zielPunkt = ev => [ev.clientX, ev.clientY - 26];
  function ablegen(daten, el, x) {
    if (!el) { zeichne(); return; }
    const feld = el.closest('.feld');
    if (feld) {
      const i = +feld.dataset.i;
      if (daten.startsWith('b:')) brettVerschieben(+daten.slice(2), i); else { gewaehlt = +daten; feldKlick(i); }
      return;
    }
    if (!el.closest('#bankKarte')) { zeichne(); return; }
    if (daten.startsWith('b:')) { zurueckAufBank(+daten.slice(2)); return; }
    const s = el.closest('.stein');
    if (s && s.dataset.ri !== undefined) {
      const r = s.getBoundingClientRect();
      steinVerschieben(+daten, +s.dataset.ri + (x > r.left + r.width / 2 ? 1 : 0));
    } else steinVerschieben(+daten, g.racks[ich()].length);
  }
  function zielMarke(el) {
    const alt = brett.querySelector('.feld.ziel'); if (alt) alt.classList.remove('ziel');
    const f = el && el.closest('.feld'); if (f) f.classList.add('ziel');
  }
  document.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'mouse' || tauschModus || denkt) return;
    const s = ev.target.closest('.stein');
    if (!s) return;
    let daten = null;
    if (s.dataset.ri !== undefined && s.closest('#baenkchen')) daten = s.dataset.ri;
    else if (s.classList.contains('neu')) daten = 'b:' + s.parentElement.dataset.i;
    if (daten !== null) zug = { daten, x0: ev.clientX, y0: ev.clientY, s, geist: null, id: ev.pointerId };
  });
  document.addEventListener('pointermove', ev => {
    if (!zug || ev.pointerId !== zug.id) return;
    if (!zug.geist) {
      if (Math.hypot(ev.clientX - zug.x0, ev.clientY - zug.y0) < 8) return;
      zug.geist = zug.s.cloneNode(true);
      zug.geist.id = 'zugGeist';
      zug.geist.classList.remove('gewaehlt');
      document.body.appendChild(zug.geist);
      zug.s.style.opacity = '.35';
    }
    zug.geist.style.left = ev.clientX + 'px';
    zug.geist.style.top = ev.clientY + 'px';
    zielMarke(document.elementFromPoint(...zielPunkt(ev)));
  });
  function zugEnde(ev) {
    if (!zug || ev.pointerId !== zug.id) return;
    const z = zug; zug = null;
    if (!z.geist) return;              // nur angetippt: das ist ein normaler Klick
    z.geist.remove(); z.s.style.opacity = ''; zielMarke(null);
    klickSperre = Date.now() + 400;    // den Klick, den der Browser nach dem Loslassen schickt, schlucken
    if (ev.type === 'pointerup') { const [x, y] = zielPunkt(ev); ablegen(z.daten, document.elementFromPoint(x, y), x); }
    else zeichne();
  }
  document.addEventListener('pointerup', zugEnde);
  document.addEventListener('pointercancel', zugEnde);
  document.addEventListener('click', ev => { if (Date.now() < klickSperre) { ev.stopPropagation(); ev.preventDefault(); } }, true);

  // Pfeiltasten: gewählten Stein nach links/rechts schieben
  document.addEventListener('keydown', ev => {
    if (gewaehlt === null || ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA') return;
    const sichtbar = g.racks[ich()].map((_, i) => i).filter(i => !offen.some(p => p.ri === i));
    const pos = sichtbar.indexOf(gewaehlt);
    if (ev.key === 'ArrowLeft' && pos > 0) { ev.preventDefault(); steinVerschieben(gewaehlt, sichtbar[pos - 1]); }
    if (ev.key === 'ArrowRight' && pos >= 0 && pos < sichtbar.length - 1) { ev.preventDefault(); steinVerschieben(gewaehlt, sichtbar[pos + 1] + 1); }
  });
  function bankKlick(ri) {
    if (tauschModus) {
      tauschWahl.has(ri) ? tauschWahl.delete(ri) : tauschWahl.add(ri);
    } else gewaehlt = gewaehlt === ri ? null : ri;
    zeichne();
  }

  function feldKlick(i) {
    if (!menschAmZug() || verdeckt || denkt || tauschModus) return;
    const r = Math.floor(i / E.SIZE), c = i % E.SIZE;
    const k = offen.findIndex(p => p.r === r && p.c === c);
    if (k >= 0) { offen.splice(k, 1); zeichne(); return; }
    if (g.board[i] && g.board[i].j) { jokerTauschFragen(i); return; }
    if (g.board[i] || gewaehlt === null || offen.some(p => p.ri === gewaehlt)) return;
    const ri = gewaehlt, t = g.racks[ich()][ri];
    gewaehlt = null;
    if (t === E.JOKER) {
      jokerFragen(L => { offen.push({ r, c, L, j: true, ri }); meldung(''); zeichne(); });
    } else {
      offen.push({ r, c, L: t, j: false, ri });
      meldung('');
      zeichne();
    }
  }

  // Index eines Steins L im Bänkchen, der nicht gerade vorläufig auf dem Brett liegt
  function freierStein(L) {
    return g.racks[ich()].findIndex((t, ri) => t === L && !offen.some(p => p.ri === ri));
  }

  // Zusatzregel: Joker auf dem Brett gegen den echten Buchstaben tauschen
  function jokerTauschFragen(i) {
    const L = g.board[i].L, ch = E.ALPHA[L];
    if (g.regeln.jokerTausch === false) { meldung(`Dieser Joker steht für ${ch}. (Joker-Tausch ist in diesem Spiel ausgeschaltet.)`); return; }
    const ri = freierStein(L);
    if (ri < 0) { meldung(`Dieser Joker steht für ${ch}. Mit einem ${ch} auf der Bank könntest Du ihn eintauschen.`); return; }
    meldung(`Joker (${ch}) vom Brett holen und Dein ${ch} dafür hinlegen? Der Tausch kostet keinen Zug.`, false, [
      [`Joker gegen ${ch} tauschen`, () => {
        if (!E.applyJokerSwap(g, ich(), i, ri)) return;
        g.zuletzt = [i];
        speichern();
        meldung(`Der Joker liegt jetzt auf Deiner Bank. Du bist weiter am Zug.`);
        zeichne();
      }, true],
      ['Abbrechen', () => meldung('')],
    ]);
  }

  function jokerFragen(fertig) {
    const box = $('jokerwahl'), reihe = $('jokerReihe');
    reihe.innerHTML = '';
    for (let L = 0; L < E.NL; L++) {
      const b = document.createElement('button'); b.textContent = E.ALPHA[L];
      b.addEventListener('click', () => { box.style.display = 'none'; fertig(L); });
      reihe.appendChild(b);
    }
    $('bJokerAbbruch').onclick = () => { box.style.display = 'none'; zeichne(); };
    box.style.display = 'flex';
  }

  $('bZurueck').addEventListener('click', () => { offen = []; gewaehlt = null; meldung(''); zeichne(); });

  $('bMischen').addEventListener('click', () => {
    offen = []; gewaehlt = null;
    const r = g.racks[ich()];
    for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
    zeichne();
  });

  $('bLegen').addEventListener('click', () => {
    const chk = E.checkShape(g.board, offen);
    if (chk.err) { meldung(chk.err, true); return; }
    const unbekannt = chk.res.words.filter(w => !lex.has(w.str)).map(w => w.str);
    if (unbekannt.length) {
      meldung(`Nicht in der Wortliste: <b>${unbekannt.join(', ')}</b>`, true, [
        ['Trotzdem gelten lassen', () => { unbekannt.forEach(w => melden(w, '+', 'im Spiel gelegt')); legen(chk); }],
        ['Ändern', () => meldung('')],
      ]);
      return;
    }
    legen(chk);
  });

  function legen(chk) {
    const pl = offen.map(p => ({ r: p.r, c: p.c, L: p.L, j: p.j }));
    E.applyPlay(g, ich(), pl, chk.dir, chk.res);
    g.zuletzt = pl.map(p => p.r * E.SIZE + p.c);
    offen = []; gewaehlt = null;
    meldung(chk.res.bingo ? 'Alle sieben Steine gelegt: +50!' : '');
    nachZug();
  }

  $('bTauschen').addEventListener('click', () => {
    if (!tauschModus) { tauschModus = true; tauschWahl.clear(); gewaehlt = null; meldung('Steine zum Tauschen anklicken, dann noch einmal auf „Tauschen“.'); zeichne(); return; }
    const tiles = [...tauschWahl].map(ri => g.racks[ich()][ri]);
    tauschModus = false; tauschWahl.clear();
    if (!tiles.length) { meldung(''); zeichne(); return; }
    E.applyExchange(g, ich(), tiles);
    meldung(`${tiles.length} Steine getauscht.`);
    nachZug();
  });

  $('bPassen').addEventListener('click', () => {
    offen = []; gewaehlt = null;
    E.applyPass(g, ich());
    meldung('');
    nachZug();
  });

  $('bTipp').addEventListener('click', () => {
    offen = [];
    const moves = E.rankMoves(g.board, g.racks[ich()], cpuDawg, lex.blocked);
    if (!moves.length) { meldung('Kein Zug gefunden. Tauschen oder passen?'); zeichne(); return; }
    // Tipp = Zug mit den meisten Punkten (anders als der Computer spart er den Joker nicht);
    // bei Gleichstand gewinnt der Zug, der den Joker schont (moves ist danach vorsortiert)
    const m = moves.reduce((best, x) => x.score > best.score ? x : best), frei = g.racks[ich()].map((t, ri) => ri);
    for (const p of m.pl) {
      const want = p.j ? E.JOKER : p.L;
      const k = frei.findIndex(ri => g.racks[ich()][ri] === want);
      offen.push({ r: p.r, c: p.c, L: p.L, j: p.j, ri: frei[k] });
      frei.splice(k, 1);
    }
    meldung(`Tipp: ${m.words[0].str} für ${m.score} Punkte – liegt als Vorschlag auf dem Brett.`);
    zeichne();
  });

  function nachZug() {
    speichern();
    if (zwei() && !g.over) {
      verdeckt = true;
      const e = g.log[g.log.length - 1];
      meldung((e && e.art === 'legt' ? `${namen()[e.p]}: <b>${e.words.join(', ')}</b> = ${e.total}${e.bingo ? ' (mit +50)' : ''}. ` : '') +
        `Gerät an <b>${namen()[g.turn]}</b> übergeben.`);
    }
    zeichne();
    if (g.over) { ende(); return; }
    if (!zwei() && g.turn === 1) computerZug();
  }

  function computerZug() {
    denkt = true;
    meldung('Computer überlegt …');
    zeichne();
    const vorher = JSON.stringify(g);
    setTimeout(() => {
      // Zusatzregel: Computer holt sich Joker, wenn er den echten Buchstaben hat
      const geholt = [];
      for (const i of E.jokerTauschMoeglich(g, 1)) {
        const L = g.board[i].L;
        if (E.applyJokerSwap(g, 1, i)) geholt.push(E.ALPHA[L]);
      }
      const vorspann = geholt.length ? `Computer holt Joker (${geholt.join(', ')}) vom Brett. ` : '';
      const moves = E.rankMoves(g.board, g.racks[1], cpuDawg, lex.blocked);
      const m = E.chooseMove(moves, g.level);
      if (m) {
        const res = E.wordsFor(g.board, m.pl, m.dir);
        E.applyPlay(g, 1, m.pl, m.dir, res);
        g.zuletzt = m.pl.map(p => p.r * E.SIZE + p.c);
        meldung(vorspann + `Computer legt <b>${res.words.map(w => w.str).join(', ')}</b> für ${res.total} Punkte.`, false,
          res.words.flatMap(w => [[`${w.str} nachschlagen`, () => nachschlagen(w.str)], [`${w.str} anfechten`, () => anfechten(vorher, w.str)]]));
      } else if (g.bag.length >= 7 && g.racks[1].some(t => t !== E.JOKER)) {
        E.applyExchange(g, 1, g.racks[1].filter(t => t !== E.JOKER));   // Joker behalten
        meldung(vorspann + 'Computer tauscht.');
      } else {
        E.applyPass(g, 1);
        meldung(vorspann + 'Computer passt.');
      }
      denkt = false;
      speichern();
      zeichne();
      if (g.over) ende();
    }, 60);
  }

  // Computerzug zurücknehmen, Wort sperren, Computer zieht neu
  function anfechten(vorher, wort) {
    if (g.turn !== 0 && !g.over) return;
    g = JSON.parse(vorher);
    melden(wort, '-', 'Computerzug angefochten');
    speichern();
    meldung(`${wort} ist ab jetzt gesperrt. Der Computer zieht neu …`);
    computerZug();
  }

  function ende() {
    const [a, b] = g.scores;
    const n = namen();
    const text = zwei() ? (a > b ? `${n[0]} gewinnt!` : a < b ? `${n[1]} gewinnt!` : 'Unentschieden.')
      : a > b ? 'Gewonnen!' : a < b ? 'Der Computer hat gewonnen.' : 'Unentschieden.';
    const rest = zwei() ? '' : g.racks[1].map(t => t === E.JOKER ? '?' : E.ALPHA[t]).join(' ');
    meldung(`<b>${text}</b> ${a} : ${b}${rest ? ` · Computer hatte noch: ${rest}` : ''}`, false,
      [['Neues Spiel', () => neuesSpiel(g.level, g.modus, g.namen), true]]);
  }

  function neuesSpiel(level, modus, nm) {
    g = E.newGame(level, { jokerTausch: $('regelJoker').checked });
    E.setMuster(g.muster);
    if (modus === 'zwei') { g.modus = 'zwei'; g.namen = nm || ['Spieler 1', 'Spieler 2']; }
    offen = []; gewaehlt = null; tauschModus = false; tauschWahl.clear();
    verdeckt = zwei();
    meldung(zwei() ? `Neues Spiel – <b>${namen()[0]}</b> beginnt.` : 'Neues Spiel – Du beginnst.');
    speichern();
    zeichne();
  }

  $('bNeu').addEventListener('click', () => {
    if (!g.over && g.moves > 0 && !confirm('Laufendes Spiel abbrechen?')) return;
    const nm = [$('name1').value.trim() || 'Spieler 1', $('name2').value.trim() || 'Spieler 2'];
    neuesSpiel($('stufe').value, $('gegner').value, nm);
  });
  function gegnerAnzeigen() {
    const z = $('gegner').value === 'zwei';
    $('stufeZeile').hidden = z; $('namenZeile').hidden = !z;
  }
  $('gegner').addEventListener('change', gegnerAnzeigen);
  $('gegner').value = zwei() ? 'zwei' : 'computer';
  if (zwei()) { $('name1').value = namen()[0]; $('name2').value = namen()[1]; }
  gegnerAnzeigen();
  $('stufe').value = g.level;
  $('regelJoker').checked = g.regeln.jokerTausch !== false;

  // Wort prüfen
  function pruefen() {
    const w = E.normWord($('pruefWort').value);
    if (!w) return;
    const ok = lex.has(w);
    const box = $('pruefErgebnis');
    box.innerHTML = ok
      ? `✓ <b>${w}</b> ist gültig${lex.custom.has(w) ? ' (von Dir aufgenommen)' : ''}. `
      : lex.blocked.has(w) ? `✗ <b>${w}</b> ist von Dir gesperrt. ` : `✗ <b>${w}</b> steht nicht in der Wortliste. `;
    if (!/^[A-ZÄÖÜ]{2,15}$/.test(w)) return;
    const knopf = (text, f) => { const b = document.createElement('button'); b.textContent = text; b.style.fontSize = '13px'; b.style.margin = '4px 6px 0 0'; b.addEventListener('click', f); box.appendChild(b); };
    knopf('Nachschlagen', () => nachschlagen(w));
    if (lex.custom.has(w) || lex.blocked.has(w)) knopf('Meldung zurücknehmen', () => { lex.custom.delete(w); lex.blocked.delete(w); delete meta[w]; eigeneSpeichern(); pruefen(); });
    else if (ok) knopf('Ist kein Wort – sperren', () => { melden(w, '-', 'Wort geprüft'); pruefen(); });
    else knopf('Fehlt – aufnehmen', () => { melden(w, '+', 'Wort geprüft'); pruefen(); });
  }
  $('bPruef').addEventListener('click', pruefen);
  $('pruefWort').addEventListener('keydown', e => { if (e.key === 'Enter') pruefen(); });

  // ---------- Rückmeldungen zur Wortliste ----------
  let meta = {};
  try { meta = JSON.parse(localStorage.getItem(META) || '{}'); } catch { meta = {}; }
  const heute = () => new Date().toISOString().slice(0, 10);

  function melden(w, art, quelle, notiz) {
    w = E.normWord(w);
    if (art === '+') { lex.blocked.delete(w); lex.custom.add(w); }
    else { lex.custom.delete(w); lex.blocked.add(w); }
    meta[w] = { quelle, datum: heute(), notiz: notiz || (meta[w] && meta[w].notiz) || '' };
    eigeneSpeichern();
    zeichne();
  }

  function zeile(w, art) { const m = meta[w] || {}; return (art === '-' ? '-' : '') + w + (m.notiz ? '  # ' + m.notiz : ''); }
  function eigeneListe() { return [...[...lex.custom].sort(), ...[...lex.blocked].sort().map(w => '-' + w)]; }
  function eigeneSpeichern() {
    for (const w of Object.keys(meta)) if (!lex.custom.has(w) && !lex.blocked.has(w)) delete meta[w];
    localStorage.setItem(EIGENE, JSON.stringify(eigeneListe()));
    localStorage.setItem(META, JSON.stringify(meta));
    $('eigene').value = [...[...lex.custom].sort().map(w => zeile(w, '+')), ...[...lex.blocked].sort().map(w => zeile(w, '-'))].join('\n');
  }
  eigeneSpeichern();
  $('bEigene').addEventListener('click', () => {
    const ok = w => /^[A-ZÄÖÜ]{2,15}$/.test(w);
    const neuC = new Set(), neuB = new Set(), notizen = {};
    for (const roh of $('eigene').value.split('\n')) {
      const [teil, ...rest] = roh.split('#');
      let w = teil.trim(); if (!w) continue;
      const gesperrt = w[0] === '-';
      w = E.normWord(w.replace(/^[+-]/, ''));
      if (!ok(w)) continue;
      (gesperrt ? neuB : neuC).add(w);
      notizen[w] = rest.join('#').trim();
    }
    for (const w of [...neuC, ...neuB]) {
      if (!meta[w]) meta[w] = { quelle: 'von Hand', datum: heute(), notiz: '' };
      meta[w].notiz = notizen[w];
    }
    lex.custom = neuC; lex.blocked = neuB;
    eigeneSpeichern();
    zeichne();
  });

  // Export als Textdatei, die tools/rueckmeldung_einpflegen.py liest
  $('bExport').addEventListener('click', async () => {
    const zeilen = ['# Wortwerk – Rückmeldungen zur Wortliste, Stand ' + heute(),
      '# Format: [+|-]WORT <TAB> Datum <TAB> Anlass <TAB> Anmerkung   (+ = fehlt, soll gelten; - = soll gesperrt werden)'];
    const add = (w, art) => { const m = meta[w] || {}; zeilen.push([art + w, m.datum || '', m.quelle || '', m.notiz || ''].join('\t')); };
    [...lex.custom].sort().forEach(w => add(w, '+'));
    [...lex.blocked].sort().forEach(w => add(w, '-'));
    if (zeilen.length === 2) { $('exportInfo').textContent = 'Keine offenen Rückmeldungen.'; return; }
    const text = zeilen.join('\r\n') + '\r\n';
    const name = 'wortwerk_rueckmeldung_' + heute() + '.txt';
    try {
      if (window.showSaveFilePicker) {
        const h = await window.showSaveFilePicker({ id: 'wortwerk', suggestedName: name, types: [{ description: 'Text', accept: { 'text/plain': ['.txt'] } }] });
        const w = await h.createWritable(); await w.write(text); await w.close();
        $('exportInfo').textContent = `Gespeichert: ${h.name} (${zeilen.length - 2} Wörter).`;
      } else if (navigator.canShare && navigator.canShare({ files: [new File([text], name, { type: 'text/plain' })] })) {
        // Handy: über „Teilen“ z. B. per Mail an sich selbst schicken, am PC in rueckmeldungen\ ablegen
        await navigator.share({ files: [new File([text], name, { type: 'text/plain' })], title: name });
        $('exportInfo').textContent = `${name} geteilt (${zeilen.length - 2} Wörter). Am PC in Projects\\Wortspiel\\rueckmeldungen ablegen und einpflegen.`;
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click();
        $('exportInfo').textContent = `${name} liegt im Download-Ordner (${zeilen.length - 2} Wörter).`;
      }
    } catch (e) { if (e.name !== 'AbortError') $('exportInfo').textContent = 'Speichern fehlgeschlagen: ' + e.message; }
  });

  // Vollbild (Handy/Tablet im Browser): blendet Adress- und Statusleiste aus. In der installierten App unnötig.
  const vollKnopf = $('bVoll');
  if (document.fullscreenEnabled && matchMedia('(pointer: coarse)').matches && !matchMedia('(display-mode: standalone)').matches) {
    vollKnopf.hidden = false;
    vollKnopf.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(e => meldung('Vollbild nicht möglich: ' + e.message, true));
    });
    document.addEventListener('fullscreenchange', () => {
      vollKnopf.textContent = document.fullscreenElement ? 'Vollbild aus' : 'Vollbild';
    });
  }

  zeichne();
  if (g.over) ende();
  else if (zwei()) meldung(`<b>${namen()[g.turn]}</b> ist am Zug.`);
  else if (g.turn === 1) computerZug();
  else if (!g.moves) meldung('Du beginnst. Das erste Wort muss über das Mittelfeld ★ gehen.');
})();
