// Wortspiel – Spiel-Logik ohne Oberfläche (läuft auch unter Node für Tests)
(function (root) {
  'use strict';

  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ';
  const NL = 29;            // Anzahl Buchstaben
  const JOKER = 29;         // Index des Jokers in Bänkchen/Beutel
  const SIZE = 15, CENTER = 7;
  const ALL = (1 << NL) - 1;
  const BINGO = 50;         // Bonus für alle 7 Steine

  // Verteilung und Werte: eigene Ableitung aus den Buchstabenhäufigkeiten der Wortliste
  // [Anzahl, Punkte]
  const TILESET = {
    E: [14, 1], T: [7, 1], R: [7, 1], A: [7, 1], N: [7, 1], S: [7, 1], L: [5, 1], I: [5, 1],
    O: [4, 2], U: [4, 2], H: [3, 2], G: [3, 2], D: [3, 2],
    B: [3, 3], M: [3, 3], K: [2, 3],
    F: [2, 4], C: [2, 4], P: [2, 4], W: [1, 4],
    Z: [1, 5], V: [1, 6], 'Ä': [1, 6], 'Ö': [1, 7], 'Ü': [1, 7],
    J: [1, 8], X: [1, 9], Y: [1, 10], Q: [1, 10],
  };
  const JOKERS = 2;
  const VAL = new Int32Array(NL + 1);
  for (const ch in TILESET) VAL[ALPHA.indexOf(ch)] = TILESET[ch][1];
  VAL[JOKER] = 0;

  // Eigene Prämienfeld-Muster, 8-fach symmetrisch aus einem Achtel (Zeile ≤ Spalte ≤ 7) erzeugt.
  // 1 = erstes Wortwerk-Muster (gilt für Spielstände von vor 2026-12-16), 2 = klassischer Stil (Ecken/Ränder 3×W,
  // Diagonalen 2×W). Jedes Spiel merkt sich sein Muster in g.muster; setMuster() schaltet PREMIUM darauf um.
  const MUSTER = {
    1: { W3: [[0, 4]], W2: [[2, 2], [4, 6], [7, 7]], B3: [[1, 5], [5, 7]], B2: [[0, 0], [2, 4], [3, 7], [6, 6]] },
    2: { W3: [[0, 0], [0, 7]], W2: [[2, 2], [3, 3], [4, 4], [7, 7]], B3: [[1, 4], [5, 6]], B2: [[0, 4], [1, 1], [2, 6], [6, 7]] },
  };
  const MUSTER_NEU = 2;
  const PREMIUM = new Array(SIZE * SIZE).fill('');
  function setMuster(n) {
    const oct = MUSTER[n] || MUSTER[MUSTER_NEU], m = SIZE - 1;
    PREMIUM.fill('');
    for (const t in oct) for (const [r, c] of oct[t]) {
      for (const [a, b] of [[r, c], [c, r], [m - r, c], [c, m - r], [r, m - c], [m - c, r], [m - r, m - c], [m - c, m - r]]) {
        PREMIUM[a * SIZE + b] = t;
      }
    }
  }
  setMuster(MUSTER_NEU);

  function toIdx(s) { const a = []; for (const ch of s) { const i = ALPHA.indexOf(ch); if (i < 0) return null; a.push(i); } return a; }
  function toStr(a) { return a.map(i => ALPHA[i]).join(''); }
  function normWord(s) { return s.trim().toUpperCase().replace(/ß/g, 'SS').replace(/ẞ/g, 'SS'); }

  // ---------- Wörterbuch (DAWG) ----------
  class Dawg {
    constructor(E, rootBlock) { this.E = E; this.root = rootBlock; }
    edge(block, L) {
      if (!block) return -1;
      const E = this.E;
      for (let i = block; ; i++) {
        const e = E[i], l = e & 31;
        if (l === L) return i;
        if (l > L || (e & 64)) return -1;
      }
    }
    hasIdx(word) {
      let b = this.root, e = -1;
      for (const L of word) { e = this.edge(b, L); if (e < 0) return false; b = this.E[e] >>> 7; }
      return e >= 0 && (this.E[e] & 32) !== 0;
    }
    // Sicht nur auf die „sicheren“ Wörter (Computer, Tipp): Wortende-Bit aus dem Bitfeld je Kante
    nurSicher(bits) {
      const E = this.E, E2 = new Uint32Array(E.length);
      for (let i = 0; i < E.length; i++) E2[i] = (E[i] & ~32) | (((bits[i >> 3] >> (i & 7)) & 1) << 5);
      return new Dawg(E2, this.root);
    }
  }

  class Lexikon {
    constructor(dawg) { this.dawg = dawg; this.custom = new Set(); this.blocked = new Set(); }
    has(str) {
      str = normWord(str);
      if (this.blocked.has(str)) return false;
      if (this.custom.has(str)) return true;
      const a = toIdx(str);
      return !!a && a.length >= 2 && this.dawg.hasIdx(a);
    }
  }

  // ---------- Spielzustand ----------
  function shuffle(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function newBag(rnd) {
    const bag = [];
    for (const ch in TILESET) for (let k = 0; k < TILESET[ch][0]; k++) bag.push(ALPHA.indexOf(ch));
    for (let k = 0; k < JOKERS; k++) bag.push(JOKER);
    return shuffle(bag, rnd || Math.random);
  }

  function newGame(level, regeln) {
    const g = {
      board: new Array(SIZE * SIZE).fill(null),   // {L, j}
      bag: newBag(),
      racks: [[], []],                               // 0 = Mensch, 1 = Computer
      scores: [0, 0],
      turn: 0, scoreless: 0, over: false, level: level || 'mittel',
      log: [], moves: 0,
      regeln: Object.assign({ jokerTausch: true }, regeln || {}),
      muster: MUSTER_NEU,
    };
    refill(g, 0); refill(g, 1);
    return g;
  }

  function refill(g, p) { while (g.racks[p].length < 7 && g.bag.length) g.racks[p].push(g.bag.pop()); }

  // ---------- Wörter einer Legung ermitteln und werten ----------
  // pl: [{r, c, L, j}] (j = Joker)
  function wordsFor(board, pl, dir) {
    const map = new Map(pl.map(p => [p.r * SIZE + p.c, p]));
    const at = (r, c) => {
      if (r < 0 || c < 0 || r >= SIZE || c >= SIZE) return null;
      const p = map.get(r * SIZE + c);
      if (p) return { L: p.L, j: !!p.j, neu: true };
      return board[r * SIZE + c];
    };
    const collect = (r, c, dr, dc) => {
      while (at(r - dr, c - dc)) { r -= dr; c -= dc; }
      const cells = [];
      for (let t; (t = at(r, c)); r += dr, c += dc) cells.push({ r, c, L: t.L, j: t.j, neu: !!t.neu });
      return cells;
    };
    const [dr, dc] = dir === 'H' ? [0, 1] : [1, 0];
    const words = [];
    const main = collect(pl[0].r, pl[0].c, dr, dc);
    if (main.length >= 2) words.push(main);
    for (const p of pl) { const x = collect(p.r, p.c, dc, dr); if (x.length >= 2) words.push(x); }
    let total = 0;
    const out = words.map(cells => {
      let sum = 0, mult = 1;
      for (const t of cells) {
        let v = t.j ? 0 : VAL[t.L];
        if (t.neu) {
          const pr = PREMIUM[t.r * SIZE + t.c];
          if (pr === 'B2') v *= 2; else if (pr === 'B3') v *= 3;
          else if (pr === 'W2') mult *= 2; else if (pr === 'W3') mult *= 3;
        }
        sum += v;
      }
      const score = sum * mult;
      total += score;
      return { str: toStr(cells.map(t => t.L)), score, cells };
    });
    const bingo = pl.length === 7 ? BINGO : 0;
    return { words: out, total: total + bingo, bingo, mainLen: main.length };
  }

  // Prüft eine Legung des Menschen auf Form-Regeln; Wortprüfung separat
  function checkShape(board, pl) {
    if (!pl.length) return { err: 'Bitte zuerst Steine aufs Brett legen.' };
    for (const p of pl) if (board[p.r * SIZE + p.c]) return { err: 'Feld ist schon belegt.' };
    const rows = new Set(pl.map(p => p.r)), cols = new Set(pl.map(p => p.c));
    let dir;
    if (rows.size === 1 && cols.size === 1) {
      const p = pl[0], b = (r, c) => r >= 0 && c >= 0 && r < SIZE && c < SIZE && board[r * SIZE + c];
      dir = (b(p.r, p.c - 1) || b(p.r, p.c + 1)) ? 'H' : 'V';
    } else if (rows.size === 1) dir = 'H';
    else if (cols.size === 1) dir = 'V';
    else return { err: 'Alle Steine müssen in einer Reihe oder einer Spalte liegen.' };
    const empty = board.every(x => !x);
    const set = new Set(pl.map(p => p.r * SIZE + p.c));
    const sorted = pl.slice().sort((a, b) => dir === 'H' ? a.c - b.c : a.r - b.r);
    const first = sorted[0], last = sorted[sorted.length - 1];
    for (let k = dir === 'H' ? first.c : first.r; k <= (dir === 'H' ? last.c : last.r); k++) {
      const idx = dir === 'H' ? first.r * SIZE + k : k * SIZE + first.c;
      if (!set.has(idx) && !board[idx]) return { err: 'Die Steine müssen lückenlos zusammenhängen.' };
    }
    if (empty) {
      if (!set.has(CENTER * SIZE + CENTER)) return { err: 'Das erste Wort muss über das Mittelfeld ★ gehen.' };
      if (pl.length < 2) return { err: 'Das erste Wort braucht mindestens zwei Buchstaben.' };
    } else {
      let touches = false;
      for (const p of pl) for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const r = p.r + dr, c = p.c + dc;
        if (r >= 0 && c >= 0 && r < SIZE && c < SIZE && board[r * SIZE + c]) touches = true;
      }
      if (!touches) return { err: 'Das Wort muss an vorhandene Steine anschließen.' };
    }
    const res = wordsFor(board, pl, dir);
    if (!res.words.length) return { err: 'Es entsteht kein Wort mit mindestens zwei Buchstaben.' };
    return { dir, res };
  }

  // ---------- Zuggenerator (Appel/Jacobson auf DAWG) ----------
  function generateMoves(board, rackTiles, dawg) {
    const E = dawg.E, ROOT = dawg.root;
    const rack = new Int32Array(NL + 1);
    for (const t of rackTiles) rack[t]++;
    const out = [], seen = new Set();
    const empty = board.every(x => !x);

    for (const tr of [false, true]) {
      const g = tr ? (r, c) => { const t = board[c * SIZE + r]; return t ? t.L : -1; }
                   : (r, c) => { const t = board[r * SIZE + c]; return t ? t.L : -1; };
      for (let r = 0; r < SIZE; r++) {
        const cross = new Int32Array(SIZE), anchor = new Uint8Array(SIZE);
        for (let c = 0; c < SIZE; c++) {
          if (g(r, c) >= 0) continue;
          const up = r > 0 && g(r - 1, c) >= 0, dn = r < SIZE - 1 && g(r + 1, c) >= 0;
          cross[c] = (up || dn) ? crossMask(g, r, c) : ALL;
          anchor[c] = empty ? (r === CENTER && c === CENTER ? 1 : 0)
            : (up || dn || (c > 0 && g(r, c - 1) >= 0) || (c < SIZE - 1 && g(r, c + 1) >= 0)) ? 1 : 0;
        }
        const left = [], placed = [];
        const record = (anchorCol) => {
          const pl = [];
          for (let i = 0; i < left.length; i++) pl.push({ c: anchorCol - left.length + i, L: left[i].L, j: left[i].j });
          for (const p of placed) pl.push(p);
          const mv = pl.map(p => tr ? { r: p.c, c: r, L: p.L, j: p.j } : { r, c: p.c, L: p.L, j: p.j });
          const key = mv.map(p => p.r * SIZE + p.c + ':' + p.L + (p.j ? '*' : '')).sort().join(',');
          if (seen.has(key)) return;
          seen.add(key);
          out.push({ pl: mv, dir: tr ? 'V' : 'H' });
        };
        const extendRight = (block, col, term, anchorCol) => {
          if (col < SIZE && g(r, col) >= 0) {
            const e = dawg.edge(block, g(r, col));
            if (e >= 0) extendRight(E[e] >>> 7, col + 1, (E[e] & 32) !== 0, anchorCol);
            return;
          }
          if (term && col > anchorCol) record(anchorCol);
          if (col >= SIZE || !block) return;
          const m = cross[col];
          for (let i = block; ; i++) {
            const e = E[i], L = e & 31;
            if (m & (1 << L)) {
              if (rack[L] > 0) {
                rack[L]--; placed.push({ c: col, L, j: false });
                extendRight(e >>> 7, col + 1, (e & 32) !== 0, anchorCol);
                placed.pop(); rack[L]++;
              }
              if (rack[JOKER] > 0) {
                rack[JOKER]--; placed.push({ c: col, L, j: true });
                extendRight(e >>> 7, col + 1, (e & 32) !== 0, anchorCol);
                placed.pop(); rack[JOKER]++;
              }
            }
            if (e & 64) break;
          }
        };
        const leftPart = (block, limit, anchorCol) => {
          extendRight(block, anchorCol, false, anchorCol);
          if (limit <= 0 || !block) return;
          for (let i = block; ; i++) {
            const e = E[i], L = e & 31;
            if (rack[L] > 0) {
              rack[L]--; left.push({ L, j: false });
              leftPart(e >>> 7, limit - 1, anchorCol);
              left.pop(); rack[L]++;
            }
            if (rack[JOKER] > 0) {
              rack[JOKER]--; left.push({ L, j: true });
              leftPart(e >>> 7, limit - 1, anchorCol);
              left.pop(); rack[JOKER]++;
            }
            if (e & 64) break;
          }
        };
        for (let c = 0; c < SIZE; c++) {
          if (!anchor[c]) continue;
          if (c > 0 && g(r, c - 1) >= 0) {
            let s = c - 1;
            while (s > 0 && g(r, s - 1) >= 0) s--;
            let b = ROOT, ok = true;
            for (let k = s; k < c; k++) { const e = dawg.edge(b, g(r, k)); if (e < 0) { ok = false; break; } b = E[e] >>> 7; }
            if (ok && b) extendRight(b, c, false, c);
          } else {
            let limit = 0;
            for (let k = c - 1; k >= 0 && g(r, k) < 0 && !anchor[k]; k--) limit++;
            leftPart(ROOT, Math.min(limit, rackTiles.length - 1), c);
          }
        }
      }
    }
    return out;

    function crossMask(g, r, c) {
      let s = r; while (s > 0 && g(s - 1, c) >= 0) s--;
      let b = ROOT;
      for (let k = s; k < r; k++) { const e = dawg.edge(b, g(k, c)); if (e < 0) return 0; b = E[e] >>> 7; }
      if (!b) return 0;
      const suf = [];
      for (let k = r + 1; k < SIZE && g(k, c) >= 0; k++) suf.push(g(k, c));
      let mask = 0;
      for (let i = b; ; i++) {
        const e = E[i], L = e & 31;
        let ok;
        if (!suf.length) ok = (e & 32) !== 0;
        else {
          let bb = e >>> 7, ee = -1; ok = true;
          for (const x of suf) { ee = dawg.edge(bb, x); if (ee < 0) { ok = false; break; } bb = E[ee] >>> 7; }
          ok = ok && (E[ee] & 32) !== 0;
        }
        if (ok) mask |= 1 << L;
        if (e & 64) break;
      }
      return mask;
    }
  }

  // Bewertet alle Züge und wählt je nach Stärke einen aus
  function rankMoves(board, rack, dawg, blocked) {
    let moves = generateMoves(board, rack, dawg);
    for (const m of moves) {
      const w = wordsFor(board, m.pl, m.dir);
      if (blocked && blocked.size && w.words.some(x => blocked.has(x.str))) { m.weg = true; continue; }
      m.score = w.total; m.words = w.words;
      // kleine Strafe, wenn ein Joker für wenig Punkte verbraucht wird
      const jok = m.pl.filter(p => p.j).length;
      m.jok = jok; m.bingo = !!w.bingo;
      m.wert = m.score - (w.bingo ? 0 : jok * 8);
    }
    moves = moves.filter(m => !m.weg);
    moves.sort((a, b) => b.wert - a.wert || b.score - a.score);
    return moves;
  }

  function chooseMove(moves, level, rnd) {
    if (!moves.length) return null;
    rnd = rnd || Math.random;
    if (level === 'stark') return moves[0];
    const best = moves[0].score;
    const target = level === 'leicht' ? 0.45 : 0.75;
    const lo = best * (target - 0.15), hi = best * (target + 0.1);
    let pool = moves.filter(m => m.score >= lo && m.score <= hi);
    if (!pool.length) pool = moves.slice(Math.floor(moves.length * (1 - target)));
    // Joker nicht für mittelmäßige Züge verschenken (außer bei 50er-Bonus)
    const ohneJoker = pool.filter(m => !m.jok || m.bingo);
    if (ohneJoker.length) pool = ohneJoker;
    else {
      const sonst = moves.filter(m => !m.jok || m.bingo);
      if (sonst.length) pool = [sonst[0]];
    }
    return pool[Math.floor(rnd() * pool.length)] || moves[0];
  }

  // Zug ausführen (gemeinsam für Mensch und Computer)
  function applyPlay(g, p, pl, dir, res) {
    for (const x of pl) {
      g.board[x.r * SIZE + x.c] = { L: x.L, j: !!x.j };
      const idx = g.racks[p].indexOf(x.j ? JOKER : x.L);
      g.racks[p].splice(idx, 1);
    }
    g.scores[p] += res.total;
    g.scoreless = res.total > 0 ? 0 : g.scoreless + 1;
    g.log.push({ p, art: 'legt', words: res.words.map(w => w.str + ' ' + w.score), total: res.total, bingo: res.bingo });
    refill(g, p);
    g.moves++;
    if (!g.racks[p].length && !g.bag.length) finish(g, p);
    else g.turn = 1 - p;
  }

  function applyExchange(g, p, tiles) {
    for (const t of tiles) { const i = g.racks[p].indexOf(t); g.racks[p].splice(i, 1); }
    refill(g, p);
    g.bag.push(...tiles); shuffle(g.bag, Math.random);
    g.scoreless++;
    g.log.push({ p, art: 'tauscht', n: tiles.length, total: 0 });
    g.turn = 1 - p;
    if (g.scoreless >= 6) finish(g, -1);
  }

  // Zusatzregel: gelegten Joker gegen den echten Buchstaben aus dem Bänkchen tauschen (kostet keinen Zug)
  function jokerTauschMoeglich(g, p) {
    if (g.regeln && g.regeln.jokerTausch === false) return [];
    const out = [];
    g.board.forEach((t, i) => { if (t && t.j && g.racks[p].includes(t.L)) out.push(i); });
    return out;
  }

  function applyJokerSwap(g, p, i, ri) {
    const t = g.board[i];
    if (!t || !t.j || (g.regeln && g.regeln.jokerTausch === false)) return false;
    if (ri === undefined) ri = g.racks[p].indexOf(t.L);
    if (ri < 0 || g.racks[p][ri] !== t.L) return false;
    g.board[i] = { L: t.L, j: false };
    g.racks[p][ri] = JOKER;
    g.log.push({ p, art: 'joker', L: t.L, total: 0 });
    return true;
  }

  function applyPass(g, p) {
    g.scoreless++;
    g.log.push({ p, art: 'passt', total: 0 });
    g.turn = 1 - p;
    if (g.scoreless >= 6) finish(g, -1);
  }

  function rackValue(r) { return r.reduce((s, t) => s + VAL[t], 0); }

  function finish(g, finisher) {
    const rest = [rackValue(g.racks[0]), rackValue(g.racks[1])];
    g.scores[0] -= rest[0]; g.scores[1] -= rest[1];
    if (finisher >= 0) g.scores[finisher] += rest[1 - finisher];
    g.over = true;
    g.log.push({ p: -1, art: 'ende', rest });
  }

  const api = {
    ALPHA, NL, JOKER, SIZE, CENTER, VAL, TILESET, PREMIUM, BINGO,
    toIdx, toStr, normWord, Dawg, Lexikon, newGame, refill, wordsFor, checkShape,
    generateMoves, rankMoves, chooseMove, applyPlay, applyExchange, applyPass, rackValue,
    jokerTauschMoeglich, applyJokerSwap, setMuster,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
