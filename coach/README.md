# Gato Coach

Play [Gato 4](https://cory56626-art.github.io/THEBOBSBATH/) with a Stockfish board that floats over your other apps.

**Open it:** https://cory56626-art.github.io/BOBPALACE/coach/

Gato sits in the page. Tap **Pop out** and the Stockfish board becomes a Picture-in-Picture video: best move, score, and a grade for your last move. It updates as you play. While you are in another app it keeps the last position.

## Any other chess app

https://cory56626-art.github.io/BOBPALACE/coach/watch.html

Tap **Watch screen**, tap **Pop out**, then open a chess game, new or already under way. It finds the board and follows the moves. Starting from a new game also teaches it the piece set; part way through, it recognises lichess's default pieces and Gato's. Needs Safari on iPadOS 27 or later for screen capture. Flat (2D) boards only.

It works out which colour you are from the board, including a new game as Black. In a late endgame, where that can mislead, set **I’m playing** to your colour.

The watcher runs the full Stockfish 19 network on all but one core (a 100 MB download, kept after the first time) and keeps thinking about the current position for up to 90 seconds. The bar left of the board is the evaluation, and the depth is shown under the score. The Gato page uses the small one-core build. If the floating window cuts part of the picture off, tap **Size**.

The **Engine** button on the watcher page switches between Stockfish 19 and [Reckless](https://github.com/codedeliveryservice/Reckless) (a 65 MB download the first time). Only one is loaded at a time.

If the red dot stops blinking when you switch apps, keep the page next to the game. For bots and for reviewing your own games, not for games against people.

## Credits

- [Stockfish 19](https://github.com/nmrugg/stockfish.js) (`stockfish/`, one memory change noted in `stockfish/README.md`, GPL-3.0, see `stockfish/Copying.txt`)
- [Reckless](https://github.com/codedeliveryservice/Reckless) (`reckless/`, AGPL-3.0, see `reckless/README.md` for the build and changes)
- cburnett pieces (`pieces.js`) by Colin M.L. Burnett, from [chessground](https://github.com/lichess-org/chessground)
- [chess.js 1.4.0](https://github.com/jhlywa/chess.js) (`lib/`, BSD-2-Clause)
