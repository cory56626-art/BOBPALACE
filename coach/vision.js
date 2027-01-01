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
    const back = samples.map(median);
    const ink = new Uint8Array(TILE * TILE);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = at(x, y);
      if (Math.abs(data[i] - back[0]) + Math.abs(data[i + 1] - back[1]) + Math.abs(data[i + 2] - back[2]) > 42) ink[y * TILE + x] = 1;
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
    squares.push({ fill: whole.length / (TILE - 8) ** 2, light: median(core.length < 12 ? whole : core), mask });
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

// The outline of the piece standing on a named square.
export function maskAt(squares, square, whiteBottom) {
  const index = (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;
  return squares[whiteBottom ? index : 63 - index].mask;
}
export function likeness(a, b) {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) { both += a[i] & b[i]; either += a[i] | b[i]; }
  return either ? both / either : 0;
}
