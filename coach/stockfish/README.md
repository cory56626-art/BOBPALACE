# Stockfish 19

Builds from the `stockfish` npm package, version 19.0.2
(https://github.com/nmrugg/stockfish.js), with one change in `stockfish-19.js`:
if a device refuses the full shared memory it asks for less (31 Dec 2026). License: GPL-3.0, see Copying.txt.
Source code is available at that repository.

- `stockfish-19.*`: the full network on several threads. The `.wasm` is split
  into six parts so no single file is huge; the page joins them again. To rebuild:
  `split -n 6 -d -a 1 stockfish-19.wasm stockfish-19.wasm.part`
- `stockfish-19-lite-single.*`: small, one thread. Answers while the full one
  downloads, and stands in wherever the full one cannot run.

Each runs as its own Web Worker and talks to the page over UCI text.
