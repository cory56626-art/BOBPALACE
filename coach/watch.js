// Watches the screen, finds a chessboard and follows the game on it.
import { show, notice, beat } from './app.js?v=3';
import { findBoards, readSquares, calibrate, readPosition, maskAt, likeness, TILE } from './vision.js?v=3';
import { Tracker, START } from './tracker.js?v=3';

const button = document.getElementById('watch'), report = document.getElementById('report');
const video = document.getElementById('capture');
const work = document.createElement('canvas');
const pen = work.getContext('2d', { willReadFrequently: true });
const tracker = new Tracker();
// A starting position that has turned around: a new game as the other colour.
const TURNED = [...START].reverse().join('');
let ticker = null, lock = null, sighting = null, previous = '', handled = '', lostAt = 0, ticks = 0, away = null, trip = null, trouble = '';
const seen = document.getElementById('seen');

function grab(x, y, w, h, width, height) {
  work.width = width; work.height = height;
  pen.drawImage(video, x, y, w, h, 0, 0, width, height);
  return pen.getImageData(0, 0, width, height);
}
const squaresAt = ({ x, y, size }) => readSquares(grab(x, y, size, size, TILE * 8, TILE * 8));

// The first board on screen that `accept` is happy with.
function search(accept) {
  const { videoWidth: w, videoHeight: h } = video;
  const scale = Math.min(1, 1100 / Math.max(w, h));
  for (const board of findBoards(grab(0, 0, w, h, Math.round(w * scale), Math.round(h * scale)))) {
    const rect = { x: board.x / scale, y: board.y / scale, size: board.size / scale };
    const squares = squaresAt(rect);
    const result = accept(squares);
    if (result) return { rect, squares, ...result };
  }
  return null;
}

function publish() {
  const moves = tracker.game.history({ verbose: true }).slice(-2).map(({ color, before, after, lan, san }) => ({ color, before, after, lan, san }));
  const side = lock.cal.whiteBottom ? 'w' : 'b';
  document.body.dataset.fen = tracker.game.fen();
  document.body.dataset.side = side;
  show({ fen: tracker.game.fen(), orientation: side, side, moves });
}

function begin(found) {
  lock = { rect: found.rect, cal: found.cal, width: video.videoWidth, height: video.videoHeight };
  tracker.reset();
  previous = handled = START; lostAt = 0;
  report.textContent = `Board found. You are ${found.cal.whiteBottom ? 'White' : 'Black'}.`;
  publish();
}

// First sight of a board. It has to hold still for two looks.
function find() {
  let boards = 0;
  const found = search(squares => { boards++; const cal = calibrate(squares); return cal && { cal }; });
  const why = found ? '' : boards ? 'I see a board, but not a new game.' : 'No board in view yet.';
  if (why && why !== trouble) { trouble = why; notice('Show me the board', why); }
  const steady = found && sighting && Math.abs(found.rect.x - sighting.x) + Math.abs(found.rect.y - sighting.y) + Math.abs(found.rect.size - sighting.size) < found.rect.size * .04;
  sighting = found?.rect || null;
  if (steady) begin(found);
}

// The board moved, changed size, or a new game was set up somewhere else.
function refind() {
  const found = search(squares => {
    const key = readPosition(squares, lock.cal);
    if (key === tracker.key || tracker.matches(key).length) return { cal: lock.cal };
    const cal = calibrate(squares);
    return cal && { cal, fresh: true };
  });
  if (!found) return;
  if (found.fresh) { begin(found); return; }
  lock = { ...lock, rect: found.rect, width: video.videoWidth, height: video.videoHeight };
  previous = handled = '';
}

function follow() {
  if (lock.width !== video.videoWidth || lock.height !== video.videoHeight) { refind(); return; }
  const squares = squaresAt(lock.rect);
  const key = readPosition(squares, lock.cal);
  const steady = key === previous;
  previous = key;
  if (!steady) return; // something is still sliding
  if (key === tracker.key) { handled = key; lostAt = 0; report.textContent = 'Watching your game.'; return; }

  if (key !== handled) {
    handled = key;
    if (key === TURNED) { begin({ rect: lock.rect, cal: calibrate(squares) || { ...lock.cal, whiteBottom: !lock.cal.whiteBottom } }); return; }
    const outcome = tracker.update(key, move => {
      const shape = maskAt(squares, move.to, lock.cal.whiteBottom);
      return ['q', 'r', 'b', 'n'].reduce((best, piece) => (likeness(shape, lock.cal.shapes[move.color + piece]) > likeness(shape, lock.cal.shapes[move.color + best]) ? piece : best), 'q');
    });
    if (outcome !== 'unknown') { lostAt = 0; report.textContent = 'Watching your game.'; publish(); return; }
    lostAt = Date.now();
  }
  if (lostAt && Date.now() - lostAt > 2500) {
    report.textContent = 'I can’t read the board right now.';
    if (ticks % 4 === 0) refind();
  }
}

// A small sample of the whole screen, to tell a live feed from a frozen one.
const glance = () => grab(0, 0, video.videoWidth, video.videoHeight, 24, 24).data;

// What the screen looked like, to show once watching has stopped.
function picture() {
  const { videoWidth: w, videoHeight: h } = video;
  const scale = Math.min(1, 1000 / w);
  grab(0, 0, w, h, Math.round(w * scale), Math.round(h * scale));
  return work.toDataURL('image/jpeg', .7);
}

// Only after stopping, or the watcher would find the board in its own report.
function reveal() {
  if (!video.videoWidth) return;
  const size = `${video.videoWidth}×${video.videoHeight}`;
  seen.querySelector('figcaption').textContent = trip
    ? `While you were away for ${trip.seconds}s it looked ${trip.looks} times and ${trip.live ? 'saw the screen change' : 'never saw the screen change'}. Capture size ${size}. Last view:`
    : `Capture size ${size}. The last thing it saw:`;
  seen.querySelector('img').src = trip?.shot || picture();
  seen.hidden = false;
}

function tick() {
  if (!video.videoWidth) return;
  ticks++;
  beat(ticks % 2 === 0);
  if (away && ++away.looks % 4 === 0) {
    const now = glance();
    if (now.some((value, i) => Math.abs(value - away.before[i]) > 24)) { away.live = true; away.shot = picture(); }
  }
  try { if (lock) follow(); else if (ticks % 2 === 0) find(); }
  catch (error) { report.textContent = `Reading failed: ${error.message}`; }
}

function stop() {
  if (ticker) reveal();
  ticker?.terminate(); ticker = null;
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  lock = null; sighting = null;
  beat(null);
  button.textContent = 'Watch screen';
}

button.addEventListener('click', async () => {
  if (ticker) { stop(); notice('Stopped', 'Tap Watch screen to start again.'); return; }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    report.textContent = 'This browser can’t capture the screen. It needs Safari on iPadOS 27 or later.';
    return;
  }
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); }
  catch (error) { report.textContent = `Screen capture didn’t start: ${error.message}`; return; }
  video.srcObject = stream;
  seen.hidden = true; trip = null; trouble = '';
  video.play().catch(() => {});
  stream.getVideoTracks()[0].addEventListener('ended', () => { stop(); notice('Stopped', 'Screen capture ended.'); });
  button.textContent = 'Stop watching';
  report.textContent = 'Now open your chess game and start a new one.';
  notice('Show me the board', 'Start a new game.');
  // A worker's clock keeps better time than the page's when it is in the background.
  ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 300)'], { type: 'text/javascript' })));
  ticker.onmessage = tick;
});

// Says afterwards whether Safari kept watching while the page was out of sight.
document.addEventListener('visibilitychange', () => {
  if (!ticker || !video.videoWidth) return;
  if (document.hidden) { away = { before: glance().slice(), live: false, looks: 0, shot: null, since: Date.now() }; return; }
  if (away && Date.now() - away.since > 4000) {
    trip = { ...away, seconds: Math.round((Date.now() - away.since) / 1000) };
    report.textContent = away.live ? 'Safari kept watching while you were away.' : 'It didn’t see anything change while you were away. Try keeping this next to your game.';
  }
  away = null;
});

notice('Tap Watch screen', '');
