// Reading a chessboard out of a screenshot. Nothing here knows any particular
// piece set: it learns what pieces look like from the starting position.
// Images are ImageData-like: { data (RGBA), width, height }.

export const TILE = 32; // a board is read as a TILE*8 square picture

// Places where two light and two dark squares meet.
function corners({ data, width, height }, d = 3) {
  const score = new Int16Array(width * height);
  for (let y = d; y < height - d; y++) for (let x = d; x < width - d; x++) {
    const a = ((y - d) * width + x - d) * 4, b = a + d * 8;
    const c = ((y + d) * width + x - d) * 4, e = c + d * 8;
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      sum += Math.abs(data[a + k] + data[e + k] - data[b + k] - data[c + k])
        - Math.abs(data[a + k] - data[e + k]) - Math.abs(data[b + k] - data[c + k]);
    }
    if (sum > 45) score[y * width + x] = sum;
  }
  const points = [], stack = [];
  for (let start = 0; start < score.length; start++) {
    if (!score[start]) continue;
    let weight = 0, sx = 0, sy = 0, size = 0;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop(), value = score[i];
      if (!value) continue;
      score[i] = 0; size++;
      weight += value; sx += value * (i % width); sy += value * Math.floor(i / width);
      stack.push(i - 1, i + 1, i - width, i + width);
    }
    if (size <= 140) points.push({ x: sx / weight + .5, y: sy / weight + .5 });
  }
  return points;
}

// Evenly spaced 7x7 blocks of corners: the inside of an 8x8 board.
export function findBoards(image) {
  const points = corners(image).sort((a, b) => a.y - b.y);
  if (points.length < 30 || points.length > 8000) return [];
  const cells = new Map(), key = (x, y) => y * 4096 + x;
  for (const p of points) {
    const k = key(p.x >> 3, p.y >> 3);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(p);
  }
  const near = (x, y, tolerance) => {
    for (let cy = (y - tolerance) >> 3; cy <= (y + tolerance) >> 3; cy++) {
      for (let cx = (x - tolerance) >> 3; cx <= (x + tolerance) >> 3; cx++) {
        for (const p of cells.get(key(cx, cy)) || []) {
          if (Math.abs(p.x - x) <= tolerance && Math.abs(p.y - y) <= tolerance) return p;
        }
      }
    }
    return null;
  };
  const found = [], done = new Set();
  const limit = Math.min(image.width, image.height) / 8 + 2;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (done.has(p)) continue;
    const row = [];
    for (let j = i - 1; j >= 0 && p.y - points[j].y <= 3; j--) row.push(points[j]);
    for (let j = i + 1; j < points.length && points[j].y - p.y <= 3; j++) row.push(points[j]);
    for (const q of row) {
      const s = q.x - p.x;
      if (s < 16 || s > limit) continue;
      const tolerance = Math.max(2.5, s * .07);
      if (!near(p.x, p.y + s, tolerance) && !near(p.x, p.y - s, tolerance)) continue;
      const grid = [];
      for (let v = 0; v < 13; v++) for (let u = 0; u < 13; u++) grid.push(near(p.x + (u - 6) * s, p.y + (v - 6) * s, tolerance));
      let best = null;
      for (let ov = 0; ov < 7; ov++) for (let ou = 0; ou < 7; ou++) {
        let count = 0;
        for (let v = 0; v < 7; v++) for (let u = 0; u < 7; u++) if (grid[(ov + v) * 13 + ou + u]) count++;
        if (count > (best?.count || 0)) best = { count, ou, ov };
      }
      if (!best || best.count < 30) continue;
      const hits = [];
      for (let v = 0; v < 7; v++) for (let u = 0; u < 7; u++) {
        const hit = grid[(best.ov + v) * 13 + best.ou + u];
        if (hit) hits.push([u, v, hit]);
      }
      // Least-squares fit of the grid to the corners that were seen.
      const n = hits.length;
      let mu = 0, mv = 0, mx = 0, my = 0;
      for (const [u, v, h] of hits) { mu += u / n; mv += v / n; mx += h.x / n; my += h.y / n; }
      let top = 0, bottom = 0;
      for (const [u, v, h] of hits) { top += (u - mu) * (h.x - mx) + (v - mv) * (h.y - my); bottom += (u - mu) ** 2 + (v - mv) ** 2; }
      const step = top / bottom;
      const board = { x: mx - step * (mu + 1), y: my - step * (mv + 1), size: step * 8, count: n };
      if (!found.some(other => Math.abs(other.x - board.x) < step / 2 && Math.abs(other.y - board.y) < step / 2 && Math.abs(other.size - board.size) < step)) found.push(board);
      if (n >= 45) for (const [, , h] of hits) done.add(h);
    }
    if (found.length > 12) break;
  }
  return found.sort((a, b) => b.count - a.count || b.size - a.size).slice(0, 6);
}

const median = values => values.length ? values.sort((a, b) => a - b)[values.length >> 1] : 0;

// For each of the 64 squares (top-left first): how much is on it, how bright it
// is, and its outline.
export function readSquares({ data, width }) {
  const squares = [];
  for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
    const at = (x, y) => ((row * TILE + y) * width + column * TILE + x) * 4;
    const samples = [[], [], []];
    for (const oy of [1, TILE - 6]) for (const ox of [1, TILE - 6]) {
      for (let y = oy; y < oy + 5; y++) for (let x = ox; x < ox + 5; x++) for (let k = 0; k < 3; k++) samples[k].push(data[at(x, y) + k]);
    }
    const back = samples.map(list => median([...list]));
    // Textured boards vary on their own, so they need a bigger difference.
    const grain = median(samples[0].map((_, i) => Math.abs(samples[0][i] - back[0]) + Math.abs(samples[1][i] - back[1]) + Math.abs(samples[2][i] - back[2])));
    const limit = Math.max(42, Math.min(90, grain * 3.5));
    // A king in check usually sits in a red glow, which is not part of it.
    let red = 0;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = at(x, y);
      if (data[i] > 140 && data[i] - data[i + 1] > 100) red++;
    }
    const glowing = red > 40;
    const ink = new Uint8Array(TILE * TILE);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = at(x, y);
      if (glowing && (data[i] - data[i + 1]) - (back[0] - back[1]) > 22) continue;
      if (Math.abs(data[i] - back[0]) + Math.abs(data[i + 1] - back[1]) + Math.abs(data[i + 2] - back[2]) > limit) ink[y * TILE + x] = 1;
    }
    // Everything reachable from the edge without crossing ink is background.
    const outside = new Uint8Array(TILE * TILE), stack = [];
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      if (x < 2 || y < 2 || x >= TILE - 2 || y >= TILE - 2) { outside[y * TILE + x] = 1; stack.push(y * TILE + x); }
    }
    while (stack.length) {
      const i = stack.pop(), x = i % TILE;
      for (const j of [x > 0 ? i - 1 : -1, x < TILE - 1 ? i + 1 : -1, i - TILE, i + TILE]) {
        if (j >= 0 && j < TILE * TILE && !outside[j] && !ink[j]) { outside[j] = 1; stack.push(j); }
      }
    }
    const mask = outside.map(value => 1 - value);
    // Colour is judged from the middle of the piece, clear of its outline.
    const inside = depth => {
      const light = [];
      for (let y = 4; y < TILE - 4; y++) for (let x = 4; x < TILE - 4; x++) {
        let deep = true;
        for (let dy = -depth; deep && dy <= depth; dy++) for (let dx = -depth; dx <= depth; dx++) if (!mask[(y + dy) * TILE + x + dx]) { deep = false; break; }
        if (!deep) continue;
        const i = at(x, y);
        light.push(.299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]);
      }
      return light;
    };
    const whole = inside(0);
    let core = inside(2);
    if (core.length < 12) core = inside(1);
    squares.push({ fill: whole.length / (TILE - 8) ** 2, light: median(core.length < 12 ? whole : core), mask, back });
  }
  return squares;
}

// Learns from a starting position, either way up. Null if it isn't one.
export function calibrate(squares) {
  const pieces = squares.filter((_, i) => i < 16 || i >= 48), empty = squares.slice(16, 48);
  const most = Math.max(...empty.map(s => s.fill)), least = Math.min(...pieces.map(s => s.fill));
  if (least - most < .06) return null;
  const top = squares.slice(0, 16), bottom = squares.slice(48);
  const mean = list => list.reduce((sum, s) => sum + s.light, 0) / list.length;
  const whiteBottom = mean(bottom) > mean(top);
  // The line between the colours goes midway between the closest two pieces.
  const palest = Math.min(...(whiteBottom ? bottom : top).map(s => s.light));
  const deepest = Math.max(...(whiteBottom ? top : bottom).map(s => s.light));
  if (palest - deepest < 30) return null;
  const light = (palest + deepest) / 2;
  const back = whiteBottom ? 'rnbqkbnr' : 'rnbkqbnr', shapes = {};
  for (let column = 0; column < 8; column++) {
    shapes[(whiteBottom ? 'b' : 'w') + back[column]] = squares[column].mask;
    shapes[(whiteBottom ? 'w' : 'b') + back[column]] = squares[56 + column].mask;
  }
  return { fill: most + (least - most) * .45, light, whiteBottom, shapes };
}

// 64 characters in a8..h1 order: '.', 'w' or 'b'.
export function readPosition(squares, { fill, light, whiteBottom }) {
  const seen = squares.map(s => (s.fill <= fill ? '.' : s.light > light ? 'w' : 'b'));
  return (whiteBottom ? seen : seen.reverse()).join('');
}

// How alike two outlines are, allowing them to be a pixel out.
function fit(a, b) {
  let best = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    let both = 0, either = 0;
    for (let y = 2; y < TILE - 2; y++) for (let x = 2; x < TILE - 2; x++) {
      const one = a[y * TILE + x], two = b[(y + dy) * TILE + x + dx];
      both += one & two; either += one | two;
    }
    if (either && both / either > best) best = both / either;
  }
  return best;
}
// The outline stretched to fill the tile, with how tall and wide it really was.
const trimmed = new WeakMap();
function trim(mask) {
  let found = trimmed.get(mask);
  if (found) return found;
  let left = TILE, right = -1, top = TILE, bottom = -1;
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    if (!mask[y * TILE + x]) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const wide = Math.max(1, right - left + 1), tall = Math.max(1, bottom - top + 1), shape = new Uint8Array(TILE * TILE);
  for (let y = 2; y < TILE - 2; y++) for (let x = 2; x < TILE - 2; x++) {
    shape[y * TILE + x] = right < 0 ? 0 : mask[(top + Math.floor((y - 2) * tall / (TILE - 4))) * TILE + left + Math.floor((x - 2) * wide / (TILE - 4))];
  }
  found = { shape, wide, tall };
  trimmed.set(mask, found);
  return found;
}
// How well an outline matches each kind of piece, given known outlines. Also
// compares shapes alone, for pieces drawn a bit bigger or smaller.
export function scores(mask, templates) {
  const result = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, own = trim(mask);
  for (const t of templates) {
    let score = fit(mask, t.mask);
    const other = trim(t.mask);
    const size = 1 - Math.abs(own.tall / own.wide - other.tall / other.wide) / 2 - Math.max(0, Math.abs(own.tall / other.tall - 1) - .1);
    if (score < .85) score = Math.max(score, fit(own.shape, other.shape) * size * .95);
    result[t.type] = Math.max(result[t.type], score);
  }
  return result;
}

// Reads any position from known piece outlines, for joining a game part way.
// `cal` is what was learnt earlier, and `mine` the colour the user says they
// are ('w' or 'b'), if either is known. Returns null if this is not a
// position, or { unreadable } if some squares could not be made out.
export function recognise(squares, templates, cal, mine) {
  if (!templates.length) return null;
  const used = squares.map((s, i) => ({ ...s, i, row: i >> 3, column: i % 8 })).filter(s => s.fill > (cal?.fill ?? .2));
  if (used.length < 2 || used.length > 32) return null;
  const lights = used.map(s => s.light), low = Math.min(...lights), high = Math.max(...lights);
  const cut = cal?.light ?? (high - low > 80 ? (low + high) / 2 : 128);
  for (const s of used) { s.color = s.light > cut ? 'w' : 'b'; s.scores = scores(s.mask, templates); }
  for (const color of ['w', 'b']) {
    const own = used.filter(s => s.color === color);
    if (!own.length) return null;
    const king = own.reduce((a, b) => (b.scores.k > a.scores.k ? b : a));
    for (const s of own) s.type = s === king ? 'k' : ['q', 'r', 'b', 'n', 'p'].reduce((a, b) => (s.scores[b] > s.scores[a] ? b : a));
  }
  const unreadable = used.filter(s => s.scores[s.type] < .5).length;
  const quality = used.reduce((sum, s) => sum + s.scores[s.type], 0) / used.length;
  if (unreadable || quality < .62) return { unreadable: unreadable || used.length, quality };
  const height = color => {
    const own = used.filter(s => s.color === color), pawns = own.filter(s => s.type === 'p');
    const list = pawns.length ? pawns : own;
    return list.reduce((sum, s) => sum + s.row, 0) / list.length;
  };
  // While most pieces are still near home they show which way round the board
  // is, whatever the last one was: this may be a new game as the other colour.
  const near = (color, rows) => used.filter(s => s.color === color && rows.includes(s.row)).length;
  const upright = near('w', [6, 7]) + near('b', [0, 1]), turned = near('b', [6, 7]) + near('w', [0, 1]);
  const plain = Math.max(upright, turned) >= 18 && Math.abs(upright - turned) >= 12;
  const whiteBottom = plain ? upright > turned : mine ? mine === 'w' : cal ? cal.whiteBottom : height('w') >= height('b');
  const cells = Array(64).fill(null);
  for (const s of used) cells[whiteBottom ? s.i : 63 - s.i] = s.color === 'w' ? s.type.toUpperCase() : s.type;
  if ([...cells.slice(0, 8), ...cells.slice(56)].some(piece => piece === 'p' || piece === 'P')) return null;
  const placement = Array.from({ length: 8 }, (_, r) => cells.slice(r * 8, r * 8 + 8).map(c => c || '1').join('').replace(/1+/g, run => run.length)).join('/');

  // The last move is usually tinted: its piece belongs to whoever just moved.
  const usual = [0, 1].map(shade => [0, 1, 2].map(k => median(squares.filter((_, i) => ((i >> 3) + i) % 2 === shade).map(s => s.back[k]))));
  const tinted = squares.map((s, i) => i).filter(i => squares[i].back.reduce((sum, v, k) => sum + Math.abs(v - usual[((i >> 3) + i) % 2][k]), 0) > 28);
  const moved = used.filter(s => tinted.includes(s.i));
  const me = mine || (whiteBottom ? 'w' : 'b'), them = me === 'w' ? 'b' : 'w';
  const vacated = tinted.length > moved.length;
  const turn = vacated && moved.length && moved.every(s => s.color === me) ? them : me;

  const at = (index, piece) => cells[index] === piece;
  const castling = [at(60, 'K') && at(63, 'R') && 'K', at(60, 'K') && at(56, 'R') && 'Q', at(4, 'k') && at(7, 'r') && 'k', at(4, 'k') && at(0, 'r') && 'q'].filter(Boolean).join('') || '-';
  return { placement, castling, turn, whiteBottom, quality, fill: cal?.fill ?? .2, light: cut };
}

// The outline of the piece standing on a named square.
export function maskAt(squares, square, whiteBottom) {
  const index = (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;
  return squares[whiteBottom ? index : 63 - index].mask;
}

// How much a starting position looks like pieces we know, the right way up.
export function familiarity(squares, whiteBottom, templates) {
  const back = whiteBottom ? 'rnbqkbnr' : 'rnbkqbnr';
  let sum = 0;
  for (let column = 0; column < 8; column++) for (const [row, type] of [[0, back[column]], [1, 'p'], [6, 'p'], [7, back[column]]]) sum += scores(squares[row * 8 + column].mask, templates)[type];
  return sum / 32;
}
