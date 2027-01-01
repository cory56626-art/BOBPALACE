// Follows a game from nothing but which squares hold white or black pieces.
import { Chess } from './lib/chess.js';

export const occupancy = fen => fen.split(' ')[0].replaceAll('/', '')
  .replace(/[1-8]/g, n => '.'.repeat(Number(n)))
  .replace(/[PNBRQK]/g, 'W').replace(/[pnbrqk]/g, 'b').replaceAll('W', 'w');

export const START = occupancy(new Chess().fen());

export class Tracker {
  constructor() { this.reset(); }
  reset() { this.game = new Chess(); }

  // Start from a position read off the board. If the side said to move could
  // take the other king, it must really be the other side's turn.
  load({ placement, turn, castling }) {
    for (const side of [turn, turn === 'w' ? 'b' : 'w']) {
      let game;
      try { game = new Chess(`${placement} ${side} ${castling} - 0 1`); } catch { continue; }
      const king = game.board().flat().find(p => p?.type === 'k' && p.color !== side);
      if (game.isAttacked(king.square, side)) continue;
      this.game = game;
      return true;
    }
    return false;
  }
  get key() { return occupancy(this.game.fen()); }

  matches(key) { return this.game.moves({ verbose: true }).filter(move => occupancy(move.after) === key); }

  // Several moves look alike only when a pawn promotes.
  play(moves, promote) {
    const piece = moves.length > 1 ? promote(moves[0]) : null;
    const { from, to, promotion } = moves.find(move => move.promotion === piece) || moves[0];
    this.game.move({ from, to, promotion });
  }

  update(key, promote = () => 'q') {
    if (key === this.key) return 'same';
    const next = this.matches(key);
    if (next.length) { this.play(next, promote); return 'moved'; }

    const history = this.game.history({ verbose: true });
    for (let i = history.length - 1; i >= 0; i--) {
      if (occupancy(history[i].before) !== key) continue;
      while (this.game.history().length > i) this.game.undo();
      return 'takeback';
    }

    // The other side answered before we looked again.
    const pairs = [];
    for (const first of this.game.moves({ verbose: true })) {
      for (const second of new Chess(first.after).moves({ verbose: true })) {
        if (occupancy(second.after) === key) pairs.push([first, second]);
      }
    }
    if (new Set(pairs.map(pair => pair.map(m => m.from + m.to).join())).size === 1) {
      for (const move of pairs[0]) this.play(this.game.moves({ verbose: true }).filter(m => m.from === move.from && m.to === move.to), promote);
      return 'moved';
    }

    // A piece held over one square and then dropped on another.
    if (history.length) {
      const last = this.game.undo();
      const instead = this.matches(key);
      if (instead.length) { this.play(instead, promote); return 'moved'; }
      this.game.move({ from: last.from, to: last.to, promotion: last.promotion });
    }
    return 'unknown';
  }
}
