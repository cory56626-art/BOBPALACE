// One of Reckless's threads. The first runs searches; the rest wait in shared
// memory to be handed a share of one. Messages are not used for that hand-over,
// because the first thread is too busy searching to let them through.
import init, { Engine, run_helper_thread } from './reckless.js?v=11';

const STACK = 8 * 1024 * 1024;
let engine = null;

self.onmessage = async ({ data }) => {
  if (data.role === 'first') {
    const wasm = await init({ module_or_path: data.module });
    engine = new Engine();
    engine.set_hash(data.hash);
    engine.set_threads(data.threads);
    const mail = data.mail;
    engine.set_dispatch((pointers, count) => {
      Atomics.store(mail, 0, count);
      for (let i = 0; i < pointers.length; i++) {
        Atomics.store(mail, i + 1, pointers[i]);
        Atomics.notify(mail, i + 1);
      }
    });
    self.postMessage({ memory: wasm.memory, status: engine.status_address() });
  } else if (data.role === 'helper') {
    const { module, memory, mail, index } = data;
    await init({ module_or_path: module, memory, thread_stack_size: STACK });
    self.postMessage({ ready: true });
    for (;;) {
      Atomics.wait(mail, index, 0);
      const pointer = Atomics.exchange(mail, index, 0) >>> 0;
      if (pointer) run_helper_thread(pointer, Atomics.load(mail, 0));
    }
  } else {
    engine.set_position(data.fen);
    engine.go_movetime(data.time, 1, line => self.postMessage(line));
    self.postMessage(`bestmove ${engine.last_bestmove()}`);
  }
};
