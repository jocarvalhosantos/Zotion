import type { ContentBlock } from "./model";
import { cloneBlock, findBlock, flattenBlocks, insertBlockInTree, moveSiblingInTree, removeBlockInTree, replaceBlockInTree, siblingsAtPath, findBlockPath } from "./blockTree";

/**
 * B2 — Undo/redo de blocos.
 *
 * Operações nomeadas com inversa: a pilha guarda o "passe" aplicado; desfazer
 * aplica a inversa, refazer aplica a direta. Quando o diff antigo→novo não se
 * reduz a ops simples (colar múltiplos blocos, dividir em Enter, etc.) usamos
 * `replaceBlocks` com snapshot completo — o undo continua exato, custando só
 * um pouco mais de espaço. Histórico por página, no máximo MAX_OPS.
 */

export const MAX_HISTORY_OPS = 50;
const COALESCE_WINDOW_MS = 800;

export type UndoOp =
  | { kind: "updateBlock"; at: number; blockId: string; before: ContentBlock; after: ContentBlock }
  | { kind: "insertBlock"; at: number; blockId: string; block: ContentBlock; anchorId: string | null }
  | { kind: "removeBlock"; at: number; blockId: string; block: ContentBlock; anchorId: string | null }
  | { kind: "moveBlock"; at: number; blockId: string; fromIndex: number; toIndex: number }
  | { kind: "replaceBlocks"; at: number; before: ContentBlock[]; after: ContentBlock[] };

function blocksEqual(a: ContentBlock, b: ContentBlock): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.type !== b.type) return false;
  for (const key of Object.keys(a) as (keyof ContentBlock)[]) {
    const av = a[key];
    const bv = b[key];
    if (av === bv) continue;
    if (key === "children") {
      const ac = av as ContentBlock[] | undefined;
      const bc = bv as ContentBlock[] | undefined;
      if (ac?.length !== bc?.length) return false;
      if (ac && bc && !ac.every((child, i) => blocksEqual(child, bc[i]))) return false;
    } else if (av !== bv) {
      return false;
    }
  }
  for (const key of Object.keys(b) as (keyof ContentBlock)[]) {
    if (!(key in a) && b[key] !== undefined) return false;
  }
  return true;
}

export function applyOp(blocks: ContentBlock[], op: UndoOp): ContentBlock[] {
  switch (op.kind) {
    case "updateBlock": return replaceBlockInTree(blocks, op.blockId, cloneBlock(op.after));
    case "insertBlock": return insertBlockInTree(blocks, cloneBlock(op.block), op.anchorId);
    case "removeBlock": return removeBlockInTree(blocks, op.blockId);
    case "moveBlock": return moveSiblingInTree(blocks, op.blockId, op.toIndex);
    case "replaceBlocks": return op.after.map(cloneBlock);
  }
}

export function invertOp(op: UndoOp): UndoOp {
  switch (op.kind) {
    case "updateBlock": return { ...op, before: op.after, after: op.before };
    case "insertBlock": return { kind: "removeBlock", at: op.at, blockId: op.blockId, block: op.block, anchorId: op.anchorId };
    case "removeBlock": return { kind: "insertBlock", at: op.at, blockId: op.blockId, block: op.block, anchorId: op.anchorId };
    case "moveBlock": return { ...op, fromIndex: op.toIndex, toIndex: op.fromIndex };
    case "replaceBlocks": return { ...op, before: op.after, after: op.before };
  }
}

/** Aplica uma sequência de ops em cascata (a saída de uma é a entrada da outra). */
export function applyOps(blocks: ContentBlock[], ops: UndoOp[]): ContentBlock[] {
  return ops.reduce((current, op) => applyOp(current, op), blocks);
}

/** Um passo = um gesto do usuário (pode ter várias ops, ex.: colar 3 blocos). */
export interface HistoryStep {
  at: number;
  ops: UndoOp[];
}

/**
 * Empilha um passo. Coalesce: passos de "updateBlock" no MESMO bloco dentro da
 * janela de 800ms (digitação) viram um único passo. Limite: MAX_HISTORY_OPS.
 */
export function pushStep(stack: HistoryStep[], ops: UndoOp[]): HistoryStep[] {
  const now = Date.now();
  if (!ops.length) return stack;
  const top = stack[stack.length - 1];
  if (
    ops.length === 1 && ops[0].kind === "updateBlock"
    && top && top.ops.length === 1 && top.ops[0].kind === "updateBlock"
    && top.ops[0].blockId === ops[0].blockId && now - top.at < COALESCE_WINDOW_MS
  ) {
    const merged: HistoryStep = { at: now, ops: [{ ...ops[0], before: top.ops[0].before }] };
    return [...stack.slice(0, -1), merged];
  }
  return [...stack, { at: now, ops }].slice(-MAX_HISTORY_OPS);
}

function shallowChanged(a: ContentBlock, b: ContentBlock): boolean {
  return !blocksEqual(a, b);
}

/** Compara as duas árvores node a node (estrutura + conteúdo, em qualquer profundidade). */
function treesEqual(a: ContentBlock[], b: ContentBlock[]): boolean {
  return a.length === b.length && a.every((block, index) => blocksEqual(block, b[index]));
}

/** Confere as ops nos dois sentidos: antiga→nova (ida) e nova→antiga (volta). */
function validateOps(ops: UndoOp[], oldBlocks: ContentBlock[], nextBlocks: ContentBlock[]): boolean {
  if (!treesEqual(applyOps(oldBlocks, ops), nextBlocks)) return false;
  const inverted = [...ops].reverse().map(invertOp);
  return treesEqual(applyOps(nextBlocks, inverted), oldBlocks);
}

function snapshotOp(oldBlocks: ContentBlock[], nextBlocks: ContentBlock[]): UndoOp[] {
  return [{ kind: "replaceBlocks", at: Date.now(), before: oldBlocks.map(cloneBlock), after: nextBlocks.map(cloneBlock) }];
}

/**
 * Deriva ops nomeadas comparando a árvore antiga e a nova.
 * Retorna [] quando nada mudou; quando não há como reduzir a ops simples —
 * ou quando a verificação de ida falha — cai em um replaceBlocks (snapshot).
 */
export function diffBlocks(oldBlocks: ContentBlock[], nextBlocks: ContentBlock[]): UndoOp[] {
  const now = Date.now();
  const oldFlat = flattenBlocks(oldBlocks);
  const newFlat = flattenBlocks(nextBlocks);
  const oldIds = oldFlat.map((block) => block.id);
  const newIds = newFlat.map((block) => block.id);
  const fallback = () => snapshotOp(oldBlocks, nextBlocks);
  const guard = (ops: UndoOp[]): UndoOp[] => (validateOps(ops, oldBlocks, nextBlocks) ? ops : fallback());

  // 1) Sem mudança estrutural: um bloco alterado no lugar. Em aninhamento os
  // ANCESTRAIS também mudam (children), então usamos o bloco alterado mais
  // profundo como candidato e a validação bidirecional confirma — se dois
  // blocos distintos mudaram, nenhum updateBlock explica a árvore e cai no snapshot.
  if (oldIds.length === newIds.length && oldIds.every((id, index) => id === newIds[index])) {
    const changed = oldFlat.filter((block, index) => shallowChanged(block, newFlat[index]));
    if (!changed.length) return [];
    const deepest = changed[changed.length - 1];
    return guard([{ kind: "updateBlock", at: now, blockId: deepest.id, before: cloneBlock(deepest), after: cloneBlock(newFlat[oldIds.indexOf(deepest.id)]) }]);
  }

  // 2) Mesmos ids, apenas reordenação: tenta cada bloco como o movido
  // (mesmo pai, índice entre irmãos diferente) e a validação confirma.
  if (oldIds.length === newIds.length && oldIds.every((id) => newIds.includes(id))) {
    for (const blockId of oldIds) {
      const oldPath = findBlockPath(oldBlocks, blockId)!;
      const newPath = findBlockPath(nextBlocks, blockId)!;
      if (JSON.stringify(oldPath.slice(0, -1)) !== JSON.stringify(newPath.slice(0, -1))) continue;
      const siblings = siblingsAtPath(oldBlocks, oldPath.slice(0, -1))!;
      const fromIndex = siblings.findIndex((item) => item.id === blockId);
      const toIndex = newPath[newPath.length - 1];
      if (fromIndex === toIndex) continue;
      const candidate: UndoOp[] = [{ kind: "moveBlock", at: now, blockId, fromIndex, toIndex }];
      if (validateOps(candidate, oldBlocks, nextBlocks)) return candidate;
    }
    return fallback();
  }

  // 3) Inserção pura: todo id antigo segue em ordem relativa no novo.
  const oldSet = new Set(oldIds);
  const addedIds = newIds.filter((id) => !oldSet.has(id));
  const removedIds = oldIds.filter((id) => !newIds.includes(id));
  if (!removedIds.length && addedIds.length) {
    const ops: UndoOp[] = addedIds.map((id) => {
      const position = newIds.indexOf(id);
      const anchor = position > 0 ? newIds[position - 1] : null;
      return { kind: "insertBlock", at: now, blockId: id, block: cloneBlock(findBlock(nextBlocks, id)!), anchorId: anchor };
    });
    return guard(ops);
  }
  // 4) Remoção pura.
  if (!addedIds.length && removedIds.length) {
    return guard(removedIds.map((id) => {
      const position = oldIds.indexOf(id);
      return { kind: "removeBlock", at: now, blockId: id, block: cloneBlock(findBlock(oldBlocks, id)!), anchorId: position > 0 ? oldIds[position - 1] : null };
    }));
  }
  // 5) Mistura (colar, dividir, mover+editar): snapshot completo.
  return fallback();
}

interface UndoResult {
  blocks: ContentBlock[];
  undo: HistoryStep[];
  redo: HistoryStep[];
}

/**
 * Desfaz o passo mais recente (aplica as inversas em ordem reversa).
 * As pilhas guardam sempre o passo ORIGINAL (direcional); o redo reaplica o
 * passo como foi, então o passo vai para a pilha de redo sem inversão.
 */
export function undoTop(current: ContentBlock[], undo: HistoryStep[], redo: HistoryStep[]): UndoResult | null {
  const step = undo[undo.length - 1];
  if (!step) return null;
  const inverted: UndoOp[] = [...step.ops].reverse().map(invertOp);
  return { blocks: applyOps(current, inverted), undo: undo.slice(0, -1), redo: [...redo, step].slice(-MAX_HISTORY_OPS) };
}

/** Refaz o passo mais recente da pilha de redo. */
export function redoTop(current: ContentBlock[], undo: HistoryStep[], redo: HistoryStep[]): UndoResult | null {
  const step = redo[redo.length - 1];
  if (!step) return null;
  return {
    blocks: applyOps(current, step.ops),
    undo: [...undo, { at: step.at, ops: [...step.ops] }].slice(-MAX_HISTORY_OPS),
    redo: redo.slice(0, -1),
  };
}
