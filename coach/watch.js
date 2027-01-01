// Watches the screen, finds a chessboard and follows the game on it.
import { show, notice, beat, warm } from './app.js?v=11';
import { findBoards, readSquares, calibrate, recognise, familiarity, scores, readPosition, maskAt, TILE } from './vision.js?v=7';
import { Tracker, START } from './tracker.js?v=5';
import { CBURNETT } from './pieces.js?v=5';
import { PIECES } from './board.js?v=3';

const button = document.getElementById('watch'), report = document.getElementById('report');
const video = document.getElementById('capture');
const work = document.createElement('canvas');
const pen = work.getContext('2d', { willReadFrequently: true });
const tracker = new Tracker();
// Outlines of common piece sets, made by reading pictures of them.
let templates = [];
async function learn() {
  const gato = (color, type) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 74 74"><g fill="${color === 'w' ? '#fff5de' : '#20323d'}" stroke="${color === 'w' ? '#20323d' : '#eee5cc'}" stroke-width="2" stroke-linejoin="round">${PIECES[type]}</g></svg>`);
  const board = document.createElement('canvas');
  board.width = board.height = TILE * 8;
  const ink = board.getContext('2d', { willReadFrequently: true });
  for (const url of [(color, type) => CBURNETT[color + type], gato]) for (const color of ['w', 'b']) {
    const types = [...'pnbrqk'];
    const images = await Promise.all(types.map(async type => { const image = new Image(); image.src = url(color, type); await image.decode(); return image; }));
    // Once on light squares and once on dark ones.
    images.forEach((image, column) => ['#f0d9b5', '#b58863'].forEach((shade, row) => {
      ink.fillStyle = shade; ink.fillRect(column * TILE, row * TILE, TILE, TILE);
      ink.drawImage(image, column * TILE, row * TILE, TILE, TILE);
    }));
    const squares = readSquares(ink.getImageData(0, 0, TILE * 8, TILE * 8));
    types.forEach((type, column) => templates.push({ type, mask: squares[column].mask }, { type, mask: squares[8 + column].mask }));
  }
}
learn().catch(error => { report.textContent = `Could not load the piece shapes: ${error.message}`; });

// A starting position that has turned around: a new game as the other colour.
const TURNED = [...START].reverse().join('');
let ticker = null, lock = null, sighting = null, previous = '', handled = '', lostAt = 0, ticks = 0, away = null, trip = null, trouble = '', last = { boards: 0, unreadable: 0 };
const seen = document.getElementById('seen');

// The colour the user says they are, or null to go by the board.
let mine = null;
const you = () => mine || (lock.cal.whiteBottom ? 'w' : 'b');
const colour = side => (side === 'w' ? 'White' : 'Black');
const watching = () => `Watching your game. You are ${colour(you())}.`;

function grab(x, y, w, h, width, height) {
  work.width = width; work.height = height;
  pen.drawImage(video, x, y, w, h, 0, 0, width, height);
  return pen.getImageData(0, 0, width, height);
}
// `turns` undoes a capture that arrives sideways or upside down.
function squaresAt({ x, y, size }, turns = 0) {
  const side = TILE * 8;
  work.width = work.height = side;
  pen.translate(side / 2, side / 2);
  pen.rotate(turns * Math.PI / 2);
  pen.drawImage(video, x, y, size, size, -side / 2, -side / 2, side, side);
  return readSquares(pen.getImageData(0, 0, side, side));
}

// The best reading of any board on screen that `accept` is happy with.
function search(accept) {
  last = { boards: 0, unreadable: 0 };
  const { videoWidth: w, videoHeight: h } = video;
  const scale = Math.min(1, 1100 / Math.max(w, h));
  for (const board of findBoards(grab(0, 0, w, h, Math.round(w * scale), Math.round(h * scale)))) {
    const rect = { x: board.x / scale, y: board.y / scale, size: board.size / scale };
    last.boards++;
    let best = null;
    for (const turns of [0, 1, 3, 2]) {
      const squares = squaresAt(rect, turns);
      const result = accept(squares);
      // A turned picture has to be clearly right to be believed.
      if (result && (turns === 0 || result.quality > .75)) {
        const rank = result.quality + (turns === 0 ? .05 : 0);
        if (!best || rank > best.rank) best = { rect, turns, squares, rank, ...result };
      }
      if (best && best.quality > .82) break;
    }
    if (best) return best;
  }
  return null;
}

function publish() {
  const moves = tracker.game.history({ verbose: true }).slice(-2).map(({ color, before, after, lan, san }) => ({ color, before, after, lan, san }));
  const orientation = lock.cal.whiteBottom ? 'w' : 'b', side = you();
  document.body.dataset.fen = tracker.game.fen();
  document.body.dataset.side = side;
  show({ fen: tracker.game.fen(), orientation, side, moves });
}

// Either a starting position (`cal`, which also teaches the piece set) or any
// position recognised from known shapes (`read`).
function begin({ rect, cal, read, turns = 0 }) {
  if (cal) tracker.reset();
  else if (!tracker.load(read)) return false;
  lock = { rect, turns, cal: cal || { fill: read.fill, light: read.light, whiteBottom: read.whiteBottom }, width: video.videoWidth, height: video.videoHeight };
  // A starting position shows exactly what this app's pieces look like.
  if (cal) templates = templates.filter(t => !t.learnt).concat(Object.entries(cal.shapes).map(([name, mask]) => ({ type: name[1], mask, learnt: true })));
  previous = handled = tracker.key; lostAt = 0;
  report.textContent = `Board found. You are ${colour(you())}.`;
  publish();
  return true;
}
const readAny = (squares, cal) => {
  const start = calibrate(squares);
  if (start) return { cal: start, quality: familiarity(squares, start.whiteBottom, templates) };
  const read = recognise(squares, templates, cal, mine);
  if (read?.unreadable) last.unreadable = last.unreadable ? Math.min(last.unreadable, read.unreadable) : read.unreadable;
  return read?.placement ? { read, quality: read.quality } : null;
};

// First sight of a board. It has to hold still for two looks.
function find() {
  const found = search(squares => readAny(squares));
  const count = last.unreadable;
  const why = found ? '' : !last.boards ? 'No board in view yet.'
    : count && count <= 8 ? `${count} square${count > 1 ? 's' : ''} unreadable. Window in the way?` : 'I see a board, but can’t read the pieces.';
  if (why && why !== trouble) { trouble = why; notice('Show me the board', why); }
  const steady = found && sighting && sighting.turns === found.turns && sighting.placement === found.read?.placement && Math.abs(found.rect.x - sighting.x) + Math.abs(found.rect.y - sighting.y) + Math.abs(found.rect.size - sighting.size) < found.rect.size * .04;
  sighting = found ? { ...found.rect, turns: found.turns, placement: found.read?.placement } : null;
  if (steady) begin(found);
}

// The board moved, changed size, or a new game was set up somewhere else.
function refind() {
  const found = search(squares => {
    const key = readPosition(squares, lock.cal);
    if (key === tracker.key || tracker.matches(key).length) return { same: true, quality: 1 };
    return readAny(squares);
  });
  if (!found) return;
  if (!found.same) { begin(found); return; }
  lock = { ...lock, rect: found.rect, turns: found.turns, width: video.videoWidth, height: video.videoHeight };
  previous = handled = '';
}

function follow() {
  if (lock.width !== video.videoWidth || lock.height !== video.videoHeight) { refind(); return; }
  const squares = squaresAt(lock.rect, lock.turns);
  const key = readPosition(squares, lock.cal);
  const steady = key === previous;
  previous = key;
  if (!steady) return; // something is still sliding
  if (key === tracker.key) { handled = key; lostAt = 0; report.textContent = watching(); return; }

  if (key !== handled) {
    handled = key;
    if (key === TURNED) { const cal = calibrate(squares); if (cal) { begin({ rect: lock.rect, turns: lock.turns, cal }); return; } }
    const outcome = tracker.update(key, move => {
      const like = scores(maskAt(squares, move.to, lock.cal.whiteBottom), templates);
      return ['q', 'r', 'b', 'n'].reduce((best, piece) => (like[piece] > like[best] ? piece : best));
    });
    if (outcome !== 'unknown') { lostAt = 0; report.textContent = watching(); publish(); return; }
    lostAt = Date.now();
  }
  // Lost the thread: just read the whole board again.
  if (lostAt && Date.now() - lostAt > 1200) {
    const again = readAny(squares, lock.cal);
    if (again && begin({ rect: lock.rect, turns: lock.turns, ...again })) return;
    report.textContent = 'I can’t read the board right now.';
    if (ticks % 4 === 0) refind();
  }
}

// A small sample of the whole screen, to tell a live feed from a frozen one.
const glance = () => grab(0, 0, video.videoWidth, video.videoHeight, 24, 24).data;

// What the screen looked like, to show once watching has stopped.
function picture() {
  const { videoWidth: w, videoHeight: h } = video;
  const scale = Math.min(1, 2400 / w);
  grab(0, 0, w, h, Math.round(w * scale), Math.round(h * scale));
  return work.toDataURL('image/jpeg', .85);
}

// Only after stopping, or the watcher would find the board in its own report.
function reveal() {
  if (!video.videoWidth) return;
  const size = `${video.videoWidth}×${video.videoHeight}`;
  seen.querySelector('figcaption').textContent = trip
    ? `While you were away for ${trip.seconds}s it looked ${trip.looks} times and ${trip.live ? 'saw the screen change' : 'never saw the screen change'}. Capture size ${size}. Last view:`
    : `Capture size ${size}. The last thing it saw:`;
  if (!lock) seen.querySelector('figcaption').textContent += ` (boards ${last.boards}, unreadable squares ${last.unreadable})`;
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

// Picking a side reads the board afresh.
const sideButton = document.getElementById('side');
sideButton.addEventListener('click', () => {
  mine = mine === null ? 'b' : mine === 'b' ? 'w' : null;
  sideButton.textContent = `I’m playing: ${mine ? colour(mine) : 'Auto'} ⇄`;
  if (!ticker) return;
  lock = null; sighting = null; trouble = '';
  notice('Show me the board', 'Reading it again.');
});

// The share sheet can save it or send it on, at full size.
document.getElementById('share').addEventListener('click', () => {
  const url = seen.querySelector('img').src;
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0));
  const file = new File([bytes], 'watcher.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file] }).catch(() => {}); return; }
  const link = Object.assign(document.createElement('a'), { href: url, download: 'watcher.jpg' });
  link.click();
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

// Using every core needs sw.js in charge of the page, which takes one reload.
// The button stays off until that is settled, so the reload cannot undo a tap.
const ready = () => { button.disabled = false; warm(); };
if (!self.crossOriginIsolated && navigator.serviceWorker && !sessionStorage.getItem('coach-reloaded')) {
  const giveUp = setTimeout(ready, 6000);
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => {
      if (!button.disabled) return;
      clearTimeout(giveUp);
      sessionStorage.setItem('coach-reloaded', '1');
      location.reload();
    })
    .catch(() => { clearTimeout(giveUp); ready(); });
} else ready();
