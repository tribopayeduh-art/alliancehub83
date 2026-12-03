import { canAnyPieceFit, canPlacePiece, checkAndClearLines, createEmptyBoard, generateRandomPieces, placePieceOnBoard } from '../src/game/engine/blockPuzzleEngine.ts';

export const BLOCK_MODEL = 'block-moves-v1';
const conflict = (message: string) => Object.assign(new Error(message), {status: 409});
function ticks(value: unknown, fallback: number, min: number, max: number) {
  const n = Number(value);
  return value == null || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, Math.round(n * 100)));
}

export function createBlockRound(bet: any, config: any, influencer: boolean) {
  const max = ticks(config?.maxMultiplier, 200, 105, 5000);
  const multiplier = ticks(config?.initialMultiplier, 100, 100, max);
  const round = {
    model: BLOCK_MODEL, userId: bet.userId, gameId: bet.gameId,
    stakeCents: Math.round(bet.betAmount * 100), version: 0,
    board: createEmptyBoard(), pieces: [] as ReturnType<typeof generateRandomPieces>,
    multiplier, max, minimum: ticks(config?.minCashoutMultiplier, 105, 105, max),
    step: influencer ? 50 : ticks(config?.lineMultiplierStep, 40, 1, 5000),
    combo: 0, lines: 0, score: 0, over: false,
    difficulty: bet.difficulty, rtpPercent: Number(config?.rtpPercent ?? 95), influencer,
  };
  round.pieces = blockPieces(round);
  round.over = !canAnyPieceFit(round.board, round.pieces);
  return round;
}

type BlockRound = ReturnType<typeof createBlockRound>;
function blockPieces(round: BlockRound) {
  return generateRandomPieces({board: round.board, difficulty: round.difficulty,
    rtpPercent: round.rtpPercent, currentMultiplier: round.multiplier / 100,
    isInfluencer: round.influencer, maxMultiplier: round.max / 100, forceLossOnMaxMultiplier: false});
}
export function blockPayout(round: BlockRound) {
  if (round.over) return 0;
  if (round.lines < 1) throw conflict('Complete uma linha para liberar o saque.');
  if (round.multiplier < round.minimum) throw conflict('O multiplicador mínimo ainda não foi alcançado.');
  return Math.round(round.stakeCents * round.multiplier / 100);
}
export function publicBlockRound(round: BlockRound) {
  const {board, pieces, version, combo, lines, score, over} = round;
  const eligible = !over && lines > 0 && round.multiplier >= round.minimum;
  return {board, pieces, version, combo, lines, score, over, eligible,
    multiplier: round.multiplier / 100, minimum: round.minimum / 100,
    payout: eligible ? blockPayout(round) / 100 : 0};
}
export function advanceBlockRound(round: BlockRound, move: {version: number; pieceIndex: number; row: number; col: number}) {
  const {version, pieceIndex, row, col} = move;
  if (round.over || version !== round.version) throw conflict('A rodada mudou. Atualize o tabuleiro.');
  if (![pieceIndex, row, col].every(Number.isSafeInteger) || row < 0 || col < 0 || row > 7 || col > 7
      || !round.pieces[pieceIndex] || !canPlacePiece(round.board, round.pieces[pieceIndex], row, col)) {
    throw conflict('A peça não cabe nesta posição.');
  }
  const piece = round.pieces[pieceIndex];
  const {newBoard, linesCleared} = checkAndClearLines(placePieceOnBoard(round.board, piece, row, col));
  const combo = linesCleared ? round.combo + 1 : 0;
  const multiplier = Math.min(round.max, round.multiplier + 3 + linesCleared * round.step + (combo > 1 ? combo * 20 : 0));
  const next = {...round, board: newBoard, combo, multiplier, version: version + 1, lines: round.lines + linesCleared,
    score: round.score + piece.shape.flat().filter(Boolean).length * 10 + linesCleared * 100 * combo,
    pieces: round.pieces.filter((_, index) => index !== pieceIndex)};
  if (!next.pieces.length) next.pieces = blockPieces(next);
  next.over = !canAnyPieceFit(next.board, next.pieces);
  return next;
}
