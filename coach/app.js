// Runs Stockfish on a position and draws the result as a video, which Safari
// can float over other apps (Picture-in-Picture). On index.html the positions
// come from Gato in the frame below; on watch.html they are read off the screen.
import { Chess } from './lib/chess.js';
import { PIECES } from './board.js?v=3';

const MOVETIME = 900;
const KEY = 'gato-coach-hints';
const $ = id => document.getElementById(id);
const cache = new Map();
let engine = null, running = null, wanted = [], view = null, failed = false;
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
function start() {
  if (engine || failed) return;
  try { engine = new Worker('./stockfish/stockfish-19-lite-single.js'); }
  catch { failed = true; return; }
  engine.onmessage = event => read(String(event.data));
  engine.onerror = () => { failed = true; engine = null; running = null; draw(); };
  engine.postMessage('uci');
  engine.postMessage('setoption name Hash value 16');
}
function read(line) {
  if (!running) return;
  if (line.startsWith('info ') && !/ (upper|lower)bound/.test(line)) {
    const score = / score (cp|mate) (-?\d+)/.exec(line), pv = / pv (.+)$/.exec(line);
    if (!score || !pv) return;
    running.result = { score: { [score[1]]: Number(score[2]) }, pv: pv[1].split(' '), depth: Number(/ depth (\d+)/.exec(line)?.[1] || 0), done: false };
    if (!running.stopped) draw();
  } else if (line.startsWith('bestmove')) {
    const { fen, result, stopped } = running;
    running = null;
    if (!stopped && result) {
      cache.set(fen, { ...result, done: true });
      if (cache.size > 400) cache.delete(cache.keys().next().value);
    }
    pump(); draw();
  }
}
// The position on the board always goes first, then whatever grading still needs.
function pump() {
  const next = engine ? wanted.find(fen => !cache.has(fen)) : null;
  if (running) {
    if (!running.stopped && running.fen !== next) { running.stopped = true; engine.postMessage('stop'); }
    return;
  }
  if (!next) return;
  running = { fen: next, result: null, stopped: false };
  engine.postMessage(`position fen ${next}`);
  engine.postMessage(`go movetime ${MOVETIME}`);
}
const lookup = fen => finished(fen) || cache.get(fen) || (running?.fen === fen ? running.result : null);

// ---- The picture in the floating window: board, arrow, best move, grade.
const SQUARE = 60;
const TONES = { best: '#8fe3a0', good: '#d0ed9c', iffy: '#f0d87a', bad: '#f4ab63', awful: '#ff7a68', '': '#f0f1e9' };
const blank = (best, grade = '') => ({ fen: new Chess().fen(), orientation: 'w', last: null, arrow: null, best, score: '', grade, tone: '' });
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
function write(text, x, y, size, color, align = 'left') {
  pen.font = `700 ${size}px -apple-system, system-ui, Arial, sans-serif`;
  pen.fillStyle = color; pen.textAlign = align;
  pen.fillText(text, x, y, align === 'left' ? 340 : 120);
}
function paint() {
  const { fen, orientation, last, arrow, best, score, grade, tone } = picture;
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
  pen.fillStyle = '#152022'; pen.fillRect(0, 480, 480, 120);
  write(best, 16, 533, 44, '#d0ed9c');
  write(score, 464, 533, 32, '#f0f1e9', 'right');
  write(grade, 16, 579, 27, TONES[tone]);
  if (pulse !== null) { pen.fillStyle = pulse ? '#ff5a4d' : '#7a2d28'; pen.beginPath(); pen.arc(464, 16, 8, 0, Math.PI * 2); pen.fill(); }
}

function draw() {
  if (!view) return;
  const { fen, orientation, side, move, last } = view;
  const turn = fen.split(' ')[1];
  const mine = !side || side === turn;
  const hints = $('hints').checked;
  const now = lookup(fen);
  const best = mine && hints ? now?.pv[0] : null;
  const name = best ? sanLine(fen, now.pv, 1)[0] : null;
  const whose = side ? 'Best' : turn === 'w' ? 'White' : 'Black';
  const headline = failed ? 'Stockfish failed'
    : finished(fen) ? 'Game over'
      : !mine ? (frame ? 'Gato’s turn' : 'Their turn')
        : !hints ? 'Your move'
          : name ? `${whose}: ${name}` : 'Thinking…';

  let grade = 'Make a move to get it graded.', tone = '';
  if (move) {
    const before = lookup(move.before), after = lookup(move.after);
    if (!before?.done || !after?.done) grade = `${move.san}: checking…`;
    else {
      const [label, kind] = gradeMove(before, after, move.lan);
      const better = kind !== 'best' && hints ? sanLine(move.before, before.pv, 1)[0] : null;
      grade = `${move.san}: ${label}${better ? ` · better was ${better}` : ''}`;
      tone = kind;
    }
  }
  picture = { fen, orientation, last: last?.lan || null, arrow: best, best: headline, score: now ? scoreText(now.score, turn) : '', grade, tone };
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
function queueClip() {
  const key = JSON.stringify(picture);
  if (key === clipShown) return;
  clearTimeout(clipTimer);
  clipTimer = setTimeout(record, 400);
}
async function record() {
  if (recording) { recordAgain = true; return; }
  recording = true;
  const key = JSON.stringify(picture);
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

// The live feed only sends a frame when the canvas is drawn, so keep drawing it.
paint();
video.srcObject = canvas.captureStream(10);
video.play().catch(() => {});
setInterval(() => { if (!clipMode) paint(); }, 250);
