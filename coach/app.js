// Runs Stockfish on a position and draws the result as a video, which Safari
// can float over other apps (Picture-in-Picture). On index.html the positions
// come from Gato in the frame below; on watch.html they are read off the screen.
import { Chess } from './lib/chess.js';
import { PIECES } from './board.js?v=3';
import { createReckless } from './reckless/engine.js?v=11';

// A quick look first so a move shows at once, then a long think on the position.
const QUICK = 1200, LONG = 90000;
// The big engines, each split up so no single file is huge.
const parts = (path, count) => Array.from({ length: count }, (_, n) => `${path}.part${n}`);
const ENGINES = {
  stockfish: { name: 'Stockfish 19', short: 'SF 19 full', megabytes: 100, box: 'stockfish-19.0.2', files: parts('./stockfish/stockfish-19.wasm', 6) },
  reckless: { name: 'Reckless', short: 'Reckless', megabytes: 65, box: 'reckless-01a2f98', files: parts('./reckless/reckless_bg.wasm', 4) },
};
const ENGINE_KEY = 'coach-engine';
const CRASH = 'coach-full-started';
const KEY = 'gato-coach-hints';
const $ = id => document.getElementById(id);
const cache = new Map();
let engine = null, running = null, wanted = [], view = null, failed = false;
let full = false, loading = '', drawn = 0;
// Which big engine is wanted, and a count that tells a stale load to give up.
let choice = 'stockfish', attempt = 0;
try { if (localStorage.getItem(ENGINE_KEY) === 'reckless') choice = 'reckless'; } catch { /* private mode */ }
const video = $('pip'), canvas = $('screen'), frame = $('gato');
const pen = canvas.getContext('2d');

// Winning chance (0-100) for the side to move.
function winChance({ cp, mate }) {
  if (mate !== undefined) return mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-0.00368208 * cp));
}
function scoreText(score, turn) {
  const sign = turn === 'w' ? 1 : -1;
  if (score.mate !== undefined) {
    if (score.mate === 0) return turn === 'w' ? '0-1' : '1-0';
    return `${score.mate * sign > 0 ? '' : '-'}M${Math.abs(score.mate)}`;
  }
  const pawns = (score.cp * sign) / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}
function sanLine(fen, pv, length = 5) {
  const board = new Chess(fen), out = [];
  for (const move of pv.slice(0, length)) {
    try { out.push(board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] }).san); }
    catch { break; }
  }
  return out;
}
// Finished positions need no engine.
function finished(fen) {
  const board = new Chess(fen);
  if (board.isCheckmate()) return { score: { mate: 0 }, pv: [], depth: 0, done: true };
  if (board.isStalemate() || board.isInsufficientMaterial()) return { score: { cp: 0 }, pv: [], depth: 0, done: true };
  return null;
}
function gradeMove(before, after, played) {
  const drop = winChance(before.score) - (100 - winChance(after.score));
  if (played === before.pv[0]) return ['Best move', 'best'];
  if (before.score.mate > 0 && !(after.score.mate <= 0) && drop < 10) return ['Missed mate', 'iffy'];
  if (drop < 2) return ['Excellent', 'best'];
  if (drop < 5) return ['Good', 'good'];
  if (drop < 10) return ['Inaccuracy', 'iffy'];
  if (drop < 20) return ['Mistake', 'bad'];
  return ['Blunder', 'awful'];
}
function listen(worker) {
  engine = worker;
  engine.onmessage = event => read(String(event.data));
  engine.onerror = () => { failed = true; engine = null; running = null; draw(); };
}
function start() {
  if (engine || failed) return;
  try { listen(new Worker('./stockfish/stockfish-19-lite-single.js')); }
  catch { failed = true; return; }
  engine.postMessage('uci');
  engine.postMessage('setoption name Hash value 32');
  if (self.crossOriginIsolated) upgrade();
  else {
    loading = frame ? '' : 'lite (full blocked)';
    status('Using the small Stockfish: this browser would not unlock the full one.');
  }
}
// Starts the engine before there is a position, so the big one is ready sooner.
export const warm = () => start();

// Said under the Watch button, so a big download or a failure can be seen.
function status(text) { const line = $('engine'); if (line) line.textContent = text; }

function launch(url, threads, hash, wait) {
  const worker = new Worker(url);
  return new Promise((resolve, reject) => {
    const give = error => { clearTimeout(limit); worker.terminate(); reject(error); };
    // Time spent in another app does not count: Safari slows the page down then.
    const late = () => { if (document.hidden) limit = setTimeout(late, wait); else give(new Error('it did not start')); };
    let limit = setTimeout(late, wait);
    worker.onerror = event => give(new Error(event.message || 'it did not start'));
    worker.onmessage = ({ data }) => {
      if (data === 'uciok') {
        worker.postMessage(`setoption name Threads value ${threads}`);
        worker.postMessage(`setoption name Hash value ${hash}`);
        worker.postMessage('isready');
      } else if (data === 'readyok') { clearTimeout(limit); resolve(worker); }
    };
    worker.postMessage('uci');
  });
}

// The pieces of a big engine, kept after the first download.
async function fetchParts(spec, tell) {
  const store = await caches.open(spec.box).catch(() => null);
  let have = 0;
  return Promise.all(spec.files.map(async name => {
    let response = await store?.match(name);
    if (!response) {
      response = await fetch(name);
      if (!response.ok) throw new Error('download failed');
      await store?.put(name, response.clone()).catch(() => {});
    }
    const bytes = await response.arrayBuffer();
    tell(++have);
    return bytes;
  }));
}
async function startStockfish(blob, threads, hash, wait) {
  const wasm = URL.createObjectURL(blob);
  const worker = await launch(`./stockfish/stockfish-19.js#${encodeURIComponent(wasm)}`, threads, hash, wait);
  URL.revokeObjectURL(wasm);
  return worker;
}
const startReckless = async (blob, threads, hash, wait) => createReckless(await blob.arrayBuffer(), threads, hash, wait);

// The small engine answers while the big one downloads, then hands over.
async function upgrade() {
  const mine = ++attempt, spec = ENGINES[choice], boot = choice === 'reckless' ? startReckless : startStockfish;
  const current = () => mine === attempt;
  let tried = false;
  try {
    // If starting it just took the page down (or the page was closed part way),
    // go again using much less memory, and only give up if that did it too.
    const marker = `${CRASH}-${choice}`, before = localStorage.getItem(marker) || '';
    const shaken = Date.now() - parseInt(before, 10) < 600000;
    if (shaken && before.endsWith('gentle')) throw new Error('it closed the page twice, try again in 10 minutes');
    const progress = have => {
      if (!current()) return;
      loading = `loading ${spec.name} ${have}/${spec.files.length}`;
      status(`Downloading ${spec.name} (${spec.megabytes} MB, first time only)… ${have} of ${spec.files.length}`);
      draw();
    };
    progress(0);
    const blob = new Blob(await fetchParts(spec, progress), { type: 'application/wasm' });
    if (!current()) return;
    const most = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 16) - 1);
    // Threads, memory for positions (MB) and how long to wait. Starting many
    // threads now and then hangs, and an iPad may refuse the bigger sizes.
    const goes = shaken ? [[1, 16, 60000]] : [[most, 128, 25000], [Math.min(most, 2), 64, 45000], [1, 16, 60000]];
    status(`Starting ${spec.name}…`);
    localStorage.setItem(marker, `${Date.now()}${shaken ? ' gentle' : ''}`);
    tried = marker;
    let next, threads, problem;
    for (const [count, hash, wait] of goes) {
      try { next = await boot(blob, count, hash, wait); threads = count; break; }
      catch (error) { problem = error; status('Starting didn’t work, trying again with less…'); }
      if (!current()) break;
    }
    if (!next) throw problem;
    localStorage.removeItem(marker);
    // The other engine may have been picked while this one was starting.
    if (!current()) { next.terminate(); return; }
    engine?.terminate();
    running = null; full = true; failed = false; loading = '';
    listen(next);
    status(`${spec.name} ready, using ${threads} ${threads === 1 ? 'core' : 'cores'}.`);
    pump(); draw();
  } catch (error) {
    // Only a page that closed mid-start should leave the marker behind.
    if (tried) try { localStorage.removeItem(tried); } catch { /* private mode */ }
    if (!current()) return;
    loading = `lite (${spec.name} failed)`;
    status(`Using the small Stockfish. ${spec.name} failed: ${error.message}`);
    draw();
  }
}
// Drops the engine in use and everything it worked out, then starts the other.
function swap(next) {
  choice = next;
  try { localStorage.setItem(ENGINE_KEY, next); } catch { /* private mode */ }
  attempt++;
  engine?.terminate();
  engine = running = null;
  full = failed = false;
  loading = '';
  cache.clear();
  start();
  pump(); draw();
}
const offer = () => {
  const button = $('engine-switch');
  if (button) button.textContent = `Engine: ${ENGINES[choice].name} ⇄`;
};
$('engine-switch')?.addEventListener('click', () => {
  swap(choice === 'stockfish' ? 'reckless' : 'stockfish');
  offer();
});
offer();

function read(line) {
  if (!running) return;
  if (line.startsWith('info ') && !/ (upper|lower)bound/.test(line)) {
    const score = / score (cp|mate) (-?\d+)/.exec(line), pv = / pv (.+)$/.exec(line);
    if (!score || !pv) return;
    running.result = { score: { [score[1]]: Number(score[2]) }, pv: pv[1].split(' '), depth: Number(/ depth (\d+)/.exec(line)?.[1] || 0), done: false, full };
    if (!running.stopped && Date.now() - drawn > 300) draw();
  } else if (line.startsWith('bestmove')) {
    const { fen, result, stopped, long } = running;
    running = null;
    const old = cache.get(fen);
    // Anything thought about for long enough is worth keeping.
    if (result && (!stopped || result.depth >= 12) && (!old || (full && !old.full) || result.depth >= old.depth)) {
      cache.set(fen, { ...result, done: true, settled: long && !stopped });
      if (cache.size > 400) cache.delete(cache.keys().next().value);
    } else if (old && long && !stopped) old.settled = true;
    pump(); draw();
  }
}
// What to think about next: anything not looked at yet, then the board again, deeply.
function job() {
  const fresh = wanted.find(fen => !cache.has(fen) || (full && !cache.get(fen).full));
  if (fresh) return { fen: fresh, time: QUICK };
  const fen = view?.fen;
  return fen && wanted.includes(fen) && !cache.get(fen).settled ? { fen, time: LONG } : null;
}
function pump() {
  const next = engine ? job() : null;
  if (running) {
    if (!running.stopped && running.fen !== next?.fen) { running.stopped = true; engine.postMessage('stop'); }
    return;
  }
  if (!next) return;
  running = { fen: next.fen, long: next.time === LONG, result: null, stopped: false };
  engine.postMessage(`position fen ${next.fen}`);
  engine.postMessage(`go movetime ${next.time}`);
}
// The deepest thing known about a position, including the search under way.
function lookup(fen) {
  const known = finished(fen) || cache.get(fen), live = running?.fen === fen ? running.result : null;
  return live && (!known || (live.full && !known.full) || live.depth > known.depth) ? live : known || null;
}
const settledOn = fen => finished(fen) || cache.get(fen);

// ---- The picture in the floating window: board, arrow, best move, grade.
const SQUARE = 60;
const TONES = { best: '#8fe3a0', good: '#d0ed9c', iffy: '#f0d87a', bad: '#f4ab63', awful: '#ff7a68', '': '#f0f1e9' };
const blank = (best, grade = '') => ({ fen: new Chess().fen(), orientation: 'w', last: null, arrow: null, best, score: '', grade, tone: '', share: 50, engine: '', you: '' });
// Safari's floating window rounds its corners and can trim the edges, so nothing
// important goes within PAD of them. The eval bar sits left of the board.
// Everything is laid out on 576 by 672, then drawn at whatever size is picked.
const WIDE = 576, TALL = 672;
// Safari can show a live picture unscaled from the bottom left corner, cutting
// off the top and right when it is bigger than the floating window. So it is
// drawn small, and the Size button is there if that is still too big.
const SIZES = [['M', 2 / 3], ['S', 1 / 2], ['L', 1]], SIZE_KEY = 'coach-size';
let size = 0, floater = null;
const PAD = 32, BAR = 24, GAP = 8, LEFT = PAD + BAR + GAP, RIGHT = LEFT + 480;
let picture = blank('Loading…'), pulse = null;

const art = Object.fromEntries(Object.entries(PIECES).map(([piece, svg]) => [piece, [...svg.matchAll(/<(path|circle)\b([^>]*)>/g)].map(([, tag, attributes]) => {
  const get = name => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];
  const shape = tag === 'path' ? new Path2D(get('d')) : new Path2D();
  if (tag === 'circle') shape.arc(Number(get('cx')), Number(get('cy')), Number(get('r')), 0, Math.PI * 2);
  return { shape, hollow: get('fill') === 'none', detail: get('class') === 'piece-detail', width: Number(get('stroke-width') || 2) };
})]));

function corner(square, orientation) {
  const file = square.charCodeAt(0) - 97, rank = Number(square[1]) - 1;
  return orientation === 'w' ? [file * SQUARE, (7 - rank) * SQUARE] : [(7 - file) * SQUARE, rank * SQUARE];
}
function paintPiece(letter, x, y) {
  const white = letter === letter.toUpperCase();
  const fill = white ? '#fff5de' : '#20323d', stroke = white ? '#20323d' : '#eee5cc';
  pen.save();
  pen.translate(x + SQUARE * .07, y + SQUARE * .07);
  pen.scale(SQUARE * .86 / 64, SQUARE * .86 / 64);
  pen.lineJoin = pen.lineCap = 'round';
  for (const part of art[letter.toLowerCase()]) {
    if (!part.hollow) { pen.fillStyle = part.detail ? stroke : fill; pen.fill(part.shape); }
    pen.strokeStyle = stroke; pen.lineWidth = part.width; pen.stroke(part.shape);
  }
  pen.restore();
}
function paintArrow(move, orientation) {
  const [ax, ay] = corner(move.slice(0, 2), orientation), [bx, by] = corner(move.slice(2, 4), orientation);
  const length = Math.hypot(bx - ax, by - ay);
  pen.save();
  pen.translate(ax + SQUARE / 2, ay + SQUARE / 2);
  pen.rotate(Math.atan2(by - ay, bx - ax));
  pen.globalAlpha = .75; pen.fillStyle = '#1f7ae0';
  pen.beginPath();
  for (const [x, y] of [[12, -6], [length - 26, -6], [length - 26, -17], [length, 0], [length - 26, 17], [length - 26, 6], [12, 6]]) pen.lineTo(x, y);
  pen.fill();
  pen.restore();
}
function write(text, x, y, size, color, align = 'left', room = align === 'left' ? 340 : 150) {
  pen.font = `700 ${size}px -apple-system, system-ui, Arial, sans-serif`;
  pen.fillStyle = color; pen.textAlign = align;
  pen.fillText(text, x, y, room);
}
// White's share of the bar grows from White's side of the board.
function paintBar(share, orientation) {
  const height = 480 * share / 100;
  pen.fillStyle = '#31363b'; pen.fillRect(PAD, PAD, BAR, 480);
  pen.fillStyle = '#f4f1e6'; pen.fillRect(PAD, PAD + (orientation === 'w' ? 480 - height : 0), BAR, height);
  pen.fillStyle = '#e0803a'; pen.fillRect(PAD, PAD + 239, BAR, 2);
}
function paint() {
  const { fen, orientation, last, arrow, best, score, grade, tone, share, engine: label, you } = picture;
  pen.setTransform(canvas.width / WIDE, 0, 0, canvas.height / TALL, 0, 0);
  pen.fillStyle = '#152022'; pen.fillRect(0, 0, WIDE, TALL);
  paintBar(share, orientation);
  pen.save();
  pen.translate(LEFT, PAD);
  for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
    // While watching the screen this board must never look checkered, or the
    // watcher could mistake its own window for the game.
    pen.fillStyle = !frame ? '#a8b8a8' : (row + column) % 2 ? '#809989' : '#e9e5d3';
    pen.fillRect(column * SQUARE, row * SQUARE, SQUARE, SQUARE);
    if (!frame) { pen.strokeStyle = '#97a797'; pen.lineWidth = 1; pen.strokeRect(column * SQUARE + .5, row * SQUARE + .5, SQUARE - 1, SQUARE - 1); }
  }
  if (last) {
    pen.fillStyle = 'rgba(208,224,90,.45)';
    for (const square of [last.slice(0, 2), last.slice(2, 4)]) pen.fillRect(...corner(square, orientation), SQUARE, SQUARE);
  }
  const ranks = fen.split(' ')[0].split('/');
  ranks.forEach((line, row) => {
    let file = 0;
    for (const item of line) {
      if (item >= '1' && item <= '8') { file += Number(item); continue; }
      paintPiece(item, ...corner(`${'abcdefgh'[file++]}${8 - row}`, orientation));
    }
  });
  if (arrow) paintArrow(arrow, orientation);
  pen.restore();
  write(best, PAD, 568, 44, '#d0ed9c');
  write(score, RIGHT, 564, 32, '#f0f1e9', 'right');
  write(label, RIGHT, 586, 15, '#92a29f', 'right');
  write(you, PAD, 592, 15, '#92a29f');
  write(grade, PAD, 620, 27, TONES[tone], 'left', RIGHT - PAD);
  if (pulse !== null) { pen.fillStyle = pulse ? '#ff5a4d' : '#7a2d28'; pen.beginPath(); pen.arc(RIGHT - 13, PAD + 13, 8, 0, Math.PI * 2); pen.fill(); }
}

function draw() {
  if (!view) return;
  drawn = Date.now();
  pump();
  const { fen, orientation, side, move, last } = view;
  const turn = fen.split(' ')[1];
  const mine = !side || side === turn;
  const hints = $('hints').checked;
  const now = lookup(fen);
  const best = mine && hints ? now?.pv[0] : null;
  const name = best ? sanLine(fen, now.pv, 1)[0] : null;
  const whose = side ? 'Best' : turn === 'w' ? 'White' : 'Black';
  const headline = failed ? 'Engine failed'
    : finished(fen) ? 'Game over'
      : !mine ? (frame ? 'Gato’s turn' : 'Their turn')
        : !hints ? 'Your move'
          : name ? `${whose}: ${name}` : 'Thinking…';

  let grade = 'Make a move to get it graded.', tone = '';
  if (move) {
    const before = settledOn(move.before), after = settledOn(move.after);
    if (!before?.done || !after?.done) grade = `${move.san}: checking…`;
    else {
      const [label, kind] = gradeMove(before, after, move.lan);
      const better = kind !== 'best' && hints ? sanLine(move.before, before.pv, 1)[0] : null;
      grade = `${move.san}: ${label}${better ? ` · better was ${better}` : ''}`;
      tone = kind;
    }
  }
  const chance = now && winChance(now.score);
  const share = !now ? picture.share : turn === 'w' ? chance : 100 - chance;
  const depth = now?.depth ? ` · depth ${now.depth}` : '';
  const engineLabel = full ? `${ENGINES[choice].short}${depth}` : loading || `SF 19 lite${depth}`;
  picture = { fen, orientation, last: last?.lan || null, arrow: best, best: headline, score: now ? scoreText(now.score, turn) : '', grade, tone, share, engine: engineLabel, you: side ? `You: ${side === 'w' ? 'White' : 'Black'}` : '' };
  $('best').textContent = headline;
  $('grade').textContent = grade;
  $('grade').dataset.tone = tone;
  paint();
  if (clipMode) queueClip();
}

// ---- Floating the video.
let clipMode = false, recording = false, recordAgain = false, clipTimer = null, checkTimer = null, clipShown = '';
const floating = () => video.webkitPresentationMode === 'picture-in-picture' || document.pictureInPictureElement === video;
const say = text => { $('grade').textContent = text; $('grade').dataset.tone = ''; };

// A clip of the current picture, looping. Used if Safari won't float the live feed.
// Depth and score tick constantly; only a real change is worth a new clip.
const clipKey = () => JSON.stringify([canvas.width, picture.fen, picture.best, picture.arrow, picture.grade, picture.orientation, picture.you, Math.round(picture.share / 5)]);
let clipQueued = '';
function queueClip() {
  const key = clipKey();
  if (key === clipShown || key === clipQueued) return;
  clipQueued = key;
  clearTimeout(clipTimer);
  clipTimer = setTimeout(record, 400);
}
async function record() {
  if (recording) { recordAgain = true; return; }
  recording = true;
  const key = clipKey();
  const ticker = setInterval(paint, 100);
  try {
    const stream = canvas.captureStream(10);
    const type = ['video/mp4', 'video/webm'].find(item => MediaRecorder.isTypeSupported(item));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    await new Promise(resolve => setTimeout(resolve, 1200));
    recorder.stop();
    await stopped;
    stream.getTracks().forEach(track => track.stop());
    const old = video.src;
    video.srcObject = null;
    video.loop = true;
    video.src = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
    await video.play();
    if (old) URL.revokeObjectURL(old);
    const first = !clipShown;
    clipShown = key;
    if (first && !floating()) say('Ready. Tap Pop out again.');
  } catch (error) {
    say(`Could not make the floating video: ${error.message}`);
  }
  clearInterval(ticker);
  recording = false;
  if (recordAgain) { recordAgain = false; queueClip(); }
}
function refused(error) {
  clearTimeout(checkTimer);
  if (floating()) return;
  if (!clipMode) { clipMode = true; say('Getting it ready another way…'); record(); return; }
  say(`Safari would not float it${error?.message ? `: ${error.message}` : ''}`);
}
$('float').addEventListener('click', () => {
  if (floating()) {
    if (video.webkitPresentationMode === 'picture-in-picture') video.webkitSetPresentationMode('inline');
    else document.exitPictureInPicture();
    return;
  }
  video.play().catch(() => {});
  try {
    // Must run straight from the tap, or Safari ignores it.
    if (video.webkitSupportsPresentationMode?.('picture-in-picture')) video.webkitSetPresentationMode('picture-in-picture');
    else if (document.pictureInPictureEnabled) video.requestPictureInPicture().catch(refused);
    else { say('This browser cannot float video.'); return; }
  } catch (error) { refused(error); return; }
  clearTimeout(checkTimer);
  checkTimer = setTimeout(refused, 1500);
});
const label = () => {
  if (floating()) clearTimeout(checkTimer);
  $('float').textContent = floating() ? 'Close float' : 'Pop out ⧉';
};
for (const type of ['webkitpresentationmodechanged', 'enterpictureinpicture', 'leavepictureinpicture']) video.addEventListener(type, label);

// Sizes the picture: the chosen size, or smaller if the window is smaller still.
// Multiples of 16, which video handles cleanly.
function fit() {
  let scale = SIZES[size][1];
  if (floater?.width && floater?.height) scale = Math.max(.35, Math.min(scale, floater.width / WIDE, floater.height / TALL));
  const width = Math.floor(WIDE * scale / 16) * 16, height = Math.floor(TALL * scale / 16) * 16;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; paint(); if (clipMode) queueClip(); }
  const button = $('size'), line = $('window');
  if (button) button.textContent = `Size ${SIZES[size][0]}`;
  if (line) line.textContent = floater?.width ? `Floating window ${floater.width} × ${floater.height}, picture ${width} × ${height}.` : '';
}
video.addEventListener('enterpictureinpicture', event => {
  floater = event.pictureInPictureWindow || null;
  floater?.addEventListener('resize', fit);
  fit();
});
video.addEventListener('leavepictureinpicture', () => { floater = null; fit(); });
$('size')?.addEventListener('click', () => {
  size = (size + 1) % SIZES.length;
  try { localStorage.setItem(SIZE_KEY, SIZES[size][0]); } catch { /* private mode */ }
  fit();
});

export function notice(best, grade = '') {
  view = null; wanted = []; pump();
  picture = blank(best, grade);
  $('best').textContent = best;
  say(grade);
  paint();
  if (clipMode) queueClip();
}
// The red dot that blinks while the screen is being read.
export function beat(on) { pulse = on; if (!clipMode) paint(); }

export function show(data) {
  // Another Gato tab may also answer; only the board in the frame counts.
  const live = frame?.contentWindow?.__INTUITION__?.fen;
  if (live && live !== data.fen) return;
  const move = data.side ? data.moves.findLast(item => item.color === data.side) : data.moves.at(-1);
  view = { fen: data.fen, orientation: data.orientation, side: data.side, move: move || null, last: data.moves.at(-1) || null };
  start();
  wanted = [view.fen, ...(move ? [move.before, move.after] : [])].filter(fen => !finished(fen));
  pump(); draw();
  if (floating()) video.play().catch(() => {});
}

try { $('hints').checked = localStorage.getItem(KEY) !== 'off'; } catch { /* private mode */ }
$('hints').addEventListener('change', () => {
  try { localStorage.setItem(KEY, $('hints').checked ? 'on' : 'off'); } catch { /* private mode */ }
  draw();
});

if (frame) {
  const channel = new BroadcastChannel('gato-board');
  channel.onmessage = ({ data }) => { if (data?.type === 'board') show(data); };
  const hello = () => channel.postMessage({ type: 'hello' });
  hello();
  const retry = setInterval(() => (view ? clearInterval(retry) : hello()), 1000);
  frame.addEventListener('load', () => {
    hello();
    // Bring Gato's board into view.
    const board = frame.contentDocument?.querySelector('.board-workspace');
    if (board) frame.contentWindow.scrollTo(0, board.getBoundingClientRect().top + frame.contentWindow.scrollY - 4);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) hello(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) video.play().catch(() => {}); });

try { size = Math.max(0, SIZES.findIndex(([name]) => name === localStorage.getItem(SIZE_KEY))); } catch { /* private mode */ }
// The live feed only sends a frame when the canvas is drawn, so keep drawing it.
fit();
paint();
video.srcObject = canvas.captureStream(10);
video.play().catch(() => {});
setInterval(() => { if (!clipMode) paint(); }, 250);
