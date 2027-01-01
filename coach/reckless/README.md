# Reckless

The chess engine from https://github.com/codedeliveryservice/Reckless, built for
the browser from commit `01a2f98cbddfcb7b59e236678736174ad2afd624` (0.10.0-dev) with its built-in network.
License: AGPL-3.0, see LICENSE.

Changes to its source are in `browser.patch`: two small exports (stop a search,
set the memory size), a larger stack, and relaxed SIMD left off because iPadOS
before 27.3 cannot run it.

To rebuild: check out that commit, `git apply browser.patch`, then follow the
`wasm` target in its Makefile, without `--enable-relaxed-simd`.
Split the result with
`split -n 4 -d -a 1 reckless_bg.wasm reckless_bg.wasm.part`.

`reckless.js` is the generated wrapper. `worker.js` and `engine.js` belong to
this page: they run Reckless in workers and make it talk like the Stockfish ones.

`reckless.js` also has one hand edit: if a device refuses the full shared memory
it asks for less (31 Dec 2026). Repeat it after rebuilding.
