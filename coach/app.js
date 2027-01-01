// Stockfish window for Gato. Gato announces its board on a BroadcastChannel;
// this page listens, analyses, and grades your last move.
import { Chess } from './lib/chess.js';
import { renderBoard } from './board.js';

const MOVETIME = 900;
const KEY = 'gato-coach-hints';
const $ = id => document.getElementById(id);
const cache = new Map();
let engine = null, running = null, wanted = [], view = null, failed = false;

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
function arrowSvg(move, orientation) {
  const point = square => {
    const file = square.charCodeAt(0) - 97, rank = Number(square[1]) - 1;
    return orientation === 'w' ? [file + .5, 7.5 - rank] : [7.5 - file, rank + .5];
  };
  const [x1, y1] = point(move.slice(0, 2)), [x2, y2] = point(move.slice(2, 4));
  const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI, length = Math.hypot(x2 - x1, y2 - y1);
  return `<g transform="translate(${x1} ${y1}) rotate(${angle})"><path d="M.2 -.09H${length - .42}V-.27L${length} 0L${length - .42} .27V.09H.2Z"/></g>`;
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

function draw() {
  if (!view) return;
  const { fen, orientation, side, move, last } = view;
  const turn = fen.split(' ')[1];
  const mine = !side || side === turn;
  const hints = $('hints').checked;
  const now = lookup(fen);
  renderBoard($('board'), fen, { orientation, disabled: true, lastMove: last ? [last.lan.slice(0, 2), last.lan.slice(2, 4)] : null });
  const best = mine && hints ? now?.pv[0] : null;
  $('arrow').innerHTML = best ? arrowSvg(best, orientation) : '';
  $('depth').textContent = now?.depth ? `depth ${now.depth}` : '';
  const white = now ? (turn === 'w' ? winChance(now.score) : 100 - winChance(now.score)) : 50;
  document.querySelector('#bar i').style.width = `${white}%`;
  $('score').textContent = now ? scoreText(now.score, turn) : '…';
  const line = best ? sanLine(fen, now.pv) : [];
  const whose = side ? 'Best' : `${turn === 'w' ? 'White' : 'Black'}’s best`;
  $('best').textContent = failed ? 'Stockfish could not load. Reload this window.'
    : finished(fen) ? 'Game over'
      : !mine ? 'Waiting for Gato…'
        : !hints ? 'Your move'
          : line.length ? `${whose}: ${line[0]}` : 'Thinking…';
  $('line').textContent = line.slice(1).join(' ');

  const grade = $('grade');
  grade.dataset.tone = '';
  if (!move) { grade.textContent = 'Make a move to get it graded.'; return; }
  const before = lookup(move.before), after = lookup(move.after);
  if (!before?.done || !after?.done) { grade.textContent = `${move.san}: checking…`; return; }
  const [label, tone] = gradeMove(before, after, move.lan);
  const better = tone !== 'best' && hints ? sanLine(move.before, before.pv, 1)[0] : null;
  grade.textContent = `${move.san}: ${label}${better ? ` · better was ${better}` : ''}`;
  grade.dataset.tone = tone;
}

function show(data) {
  const move = data.side ? data.moves.findLast(item => item.color === data.side) : data.moves.at(-1);
  view = { fen: data.fen, orientation: data.orientation, side: data.side, move: move || null, last: data.moves.at(-1) || null };
  $('waiting').hidden = true;
  $('coach').hidden = false;
  start();
  wanted = [view.fen, ...(move ? [move.before, move.after] : [])].filter(fen => !finished(fen));
  pump(); draw();
}

try { $('hints').checked = localStorage.getItem(KEY) !== 'off'; } catch { /* private mode */ }
$('hints').addEventListener('change', () => {
  try { localStorage.setItem(KEY, $('hints').checked ? 'on' : 'off'); } catch { /* private mode */ }
  draw();
});

const channel = new BroadcastChannel('gato-board');
channel.onmessage = ({ data }) => { if (data?.type === 'board') show(data); };
// Ask Gato for the current board, now and whenever this window comes back.
const hello = () => channel.postMessage({ type: 'hello' });
hello();
addEventListener('pageshow', hello);
addEventListener('focus', hello);
document.addEventListener('visibilitychange', () => { if (!document.hidden) hello(); });
const retry = setInterval(() => (view ? clearInterval(retry) : hello()), 2000);
