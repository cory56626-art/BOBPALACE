// Starts Reckless and dresses it up as a Stockfish worker, so the page can talk
// to either engine the same way.

function answer(worker, message, wait) {
  return new Promise((resolve, reject) => {
    // Time spent in another app does not count: Safari slows the page down then.
    const late = () => { if (document.hidden) limit = setTimeout(late, wait); else reject(new Error('it did not start')); };
    let limit = setTimeout(late, wait);
    worker.onmessage = ({ data }) => { clearTimeout(limit); resolve(data); };
    worker.onerror = event => { clearTimeout(limit); reject(new Error(event.message || 'it did not start')); };
    worker.postMessage(message);
  });
}

export async function createReckless(bytes, threads, hash, wait) {
  const module = await WebAssembly.compile(bytes);
  const mail = new Int32Array(new SharedArrayBuffer(4 * 32));
  const url = new URL('./worker.js?v=11', import.meta.url);
  const first = new Worker(url, { type: 'module' });
  const workers = [first];
  try {
    const { memory, status } = await answer(first, { role: 'first', module, mail, threads, hash }, wait);
    for (let index = 1; index < threads; index++) {
      const helper = new Worker(url, { type: 'module' });
      workers.push(helper);
      await answer(helper, { role: 'helper', module, memory, mail, index }, wait);
    }

    let fen = null, halting = null;
    const calm = () => { clearInterval(halting); halting = null; };
    const engine = {
      onmessage: null,
      onerror: null,
      postMessage(text) {
        if (text.startsWith('position fen ')) fen = text.slice(13);
        else if (text.startsWith('go movetime ')) first.postMessage({ fen, time: Number(text.slice(12)) });
        else if (text === 'stop' && !halting) {
          // Written straight into the engine's memory, and repeated in case the
          // search had not begun yet.
          const halt = () => Atomics.store(new Int32Array(memory.buffer), status >>> 2, 0);
          halt();
          halting = setInterval(halt, 40);
        }
      },
      terminate() { calm(); workers.forEach(worker => worker.terminate()); },
    };
    first.onmessage = ({ data }) => {
      if (data.startsWith('bestmove')) calm();
      engine.onmessage?.({ data });
    };
    first.onerror = event => engine.onerror?.(event);
    return engine;
  } catch (error) {
    workers.forEach(worker => worker.terminate());
    throw error;
  }
}
