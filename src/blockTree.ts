import type { ContentBlock } from "./model";

/**
 * B1 — Aninhamento de blocos (fase 1).
 *
 * O bloco ganha `children?: ContentBlock[]` (blocos filhos embutidos). Todo o
 * restante do app continua falando a "lista plana de topo"; este módulo é a
 * ponte: flatten (ordem de leitura), busca por id e mutações puras por id que
 * preservam a árvore, em qualquer profundidade. Fase 2 (colunas + dnd de
 * árvore) reaproveita estes ops.
 */

const MAX_DEPTH = 8;

export function cloneBlock(block: ContentBlock): ContentBlock {
  return { ...block, children: block.children ? block.children.map(cloneBlock) : undefined };
}

/** Clona o bloco e gera novos ids em toda a subárvore (duplicar/colar). */
export function reidBlock(block: ContentBlock, makeId: (prefix: string) => string): ContentBlock {
  return { ...cloneBlock(block), id: makeId("block"), children: block.children?.map((child) => reidBlock(child, makeId)) };
}

/** Lista plana em ordem de leitura (DFS): pai antes dos filhos. */
export function flattenBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const flat: ContentBlock[] = [];
  const walk = (siblings: ContentBlock[]) => {
    for (const block of siblings) {
      flat.push(block);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return flat;
}

/** Caminho (índices) do bloco a partir do topo. Ex.: [2, 0] = 1º filho do 3º bloco. */
export function findBlockPath(blocks: ContentBlock[], id: string): number[] | null {
  const walk = (siblings: ContentBlock[], path: number[]): number[] | null => {
    for (let index = 0; index < siblings.length; index += 1) {
      const block = siblings[index];
      if (block.id === id) return [...path, index];
      if (block.children?.length) {
        const found = walk(block.children, [...path, index]);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(blocks, []);
}

export function findBlock(blocks: ContentBlock[], id: string): ContentBlock | null {
  const path = findBlockPath(blocks, id);
  if (!path || !path.length) return null;
  let siblings = blocks;
  let block: ContentBlock | null = null;
  for (const index of path) {
    block = siblings[index] ?? null;
    if (!block) return null;
    siblings = block.children ?? [];
  }
  return block;
}

/** Pai do bloco (ou null se está no topo). */
export function findParent(blocks: ContentBlock[], id: string): ContentBlock | null {
  const path = findBlockPath(blocks, id);
  if (!path || path.length < 2) return null;
  let siblings = blocks;
  let current: ContentBlock | null = null;
  for (let depth = 0; depth < path.length - 1; depth += 1) {
    current = siblings[path[depth]] ?? null;
    if (!current?.children) return null;
    siblings = current.children;
  }
  return current;
}

export function blockDepth(blocks: ContentBlock[], id: string): number {
  const path = findBlockPath(blocks, id);
  return path ? path.length - 1 : 0;
}

/** Lista de irmãos onde o bloco mora, dada a `parentPath` (caminho até o pai). */
export function siblingsAtPath(blocks: ContentBlock[], parentPath: number[]): ContentBlock[] | null {
  let siblings = blocks;
  for (const index of parentPath) {
    const current = siblings[index];
    if (!current?.children) return null;
    siblings = current.children;
  }
  return siblings;
}

/** Aplica `fn` à lista de irmãos localizada em `parentPath`, preservando o resto da árvore. */
function replaceSiblingsAt(blocks: ContentBlock[], parentPath: number[], fn: (siblings: ContentBlock[]) => ContentBlock[]): ContentBlock[] {
  if (parentPath.length === 0) return fn(blocks);
  const [head, ...rest] = parentPath;
  return blocks.map((block, index) => {
    if (index !== head || !block.children?.length) return block;
    return { ...block, children: replaceSiblingsAt(block.children, rest, fn) };
  });
}

/** Substitui o bloco (subárvore) pelo id; retorna a árvore original se o id não existe. */
export function replaceBlockInTree(blocks: ContentBlock[], id: string, replacement: ContentBlock): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path) return blocks;
  const clone = cloneBlock(replacement);
  return replaceSiblingsAt(blocks, path.slice(0, -1), (siblings) =>
    siblings.map((item) => (item.id === id ? clone : item)));
}

/** Aplica `patch` ao bloco pelo id (sem alterar a subárvore). */
export function updateBlockInTree(blocks: ContentBlock[], id: string, patch: Partial<ContentBlock>): ContentBlock[] {
  const target = findBlock(blocks, id);
  if (!target) return blocks;
  return replaceBlockInTree(blocks, id, { ...target, ...patch });
}

/**
 * Insere um bloco como irmão seguinte de `afterId`.
 * `afterId` = null → insere no começo da lista de topo (posição 0).
 */
export function insertBlockInTree(blocks: ContentBlock[], block: ContentBlock, afterId: string | null): ContentBlock[] {
  if (afterId !== null && !findBlockPath(blocks, afterId)) return blocks;
  const path = afterId === null ? [] : findBlockPath(blocks, afterId)!;
  const parentPath = path.slice(0, -1);
  const anchorIndex = afterId === null ? -1 : path[path.length - 1];
  return replaceSiblingsAt(blocks, parentPath, (siblings) => {
    const next = [...siblings];
    next.splice(anchorIndex + 1, 0, cloneBlock(block));
    return next;
  });
}

/** Remove o bloco (e a subárvore inteira) pelo id. */
export function removeBlockInTree(blocks: ContentBlock[], id: string): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path) return blocks;
  return replaceSiblingsAt(blocks, path.slice(0, -1), (siblings) =>
    siblings.filter((item) => item.id !== id));
}

/** Substitui o bloco `id` por uma sequência de blocos, na mesma posição na árvore. */
export function replaceBlocksInTree(blocks: ContentBlock[], id: string, replacements: ContentBlock[]): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path) return blocks;
  return replaceSiblingsAt(blocks, path.slice(0, -1), (siblings) => {
    const index = siblings.findIndex((item) => item.id === id);
    const next = siblings.filter((item) => item.id !== id);
    next.splice(Math.max(0, index), 0, ...replacements.map(cloneBlock));
    return next;
  });
}

/**
 * Indenta: o bloco (com subárvore) vira o ÚLTIMO filho do irmão anterior.
 * Limitado a MAX_DEPTH. Retorna a árvore original se não há irmão anterior.
 */
export function indentBlockInTree(blocks: ContentBlock[], id: string): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path || path.length > MAX_DEPTH) return blocks;
  const siblings = siblingsAtPath(blocks, path.slice(0, -1));
  const index = path[path.length - 1];
  if (!siblings || index === 0) return blocks;
  return replaceSiblingsAt(blocks, path.slice(0, -1), (items) => {
    const target = items[index];
    const previous = items[index - 1];
    const without = items.filter((item) => item.id !== id);
    return without.map((item) => (item.id === previous.id ? { ...item, children: [...(item.children ?? []), target] } : item));
  });
}

/**
 * Dedenta: o bloco sobe um nível e vira irmão seguinte do PAI.
 * Retorna a árvore original se já está no topo.
 */
export function outdentBlockInTree(blocks: ContentBlock[], id: string): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path || path.length < 2) return blocks;
  const target = findBlock(blocks, id);
  if (!target) return blocks;
  const parentIndex = path[path.length - 2];
  const without = replaceSiblingsAt(blocks, path.slice(0, -1), (siblings) =>
    siblings.filter((item) => item.id !== id));
  const clone = cloneBlock(target);
  return replaceSiblingsAt(without, path.slice(0, -2), (siblings) => {
    const next = [...siblings];
    next.splice(parentIndex + 1, 0, clone);
    return next;
  });
}

/** Move um bloco dentro da MESMA lista de irmãos (posição toIndex, sem removê-lo do lugar). */
export function moveSiblingInTree(blocks: ContentBlock[], id: string, toIndex: number): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path) return blocks;
  const siblings = siblingsAtPath(blocks, path.slice(0, -1));
  const index = path[path.length - 1];
  if (!siblings || toIndex < 0 || toIndex >= siblings.length || toIndex === index) return blocks;
  return replaceSiblingsAt(blocks, path.slice(0, -1), (items) => {
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(toIndex, 0, moved);
    return next;
  });
}

/**
 * Migração idempotente (B1): toggle com `details` (string) vira bloco filho.
 * Roda no load da biblioteca — dados antigos continuam abrindo normalmente.
 */
export function migrateBlockTree(blocks: ContentBlock[]): ContentBlock[] {
  let changed = false;
  const migrate = (siblings: ContentBlock[]): ContentBlock[] =>
    siblings.map((block) => {
      let children = block.children ? migrate(block.children) : undefined;
      let details = block.details;
      if (block.type === "toggle" && typeof details === "string" && details.trim() && !children?.length) {
        children = [{ id: `block-${block.id}-details`, type: "paragraph", text: details }];
        details = undefined;
      }
      const childrenChanged = children !== block.children;
      const detailsChanged = details !== block.details;
      if (!childrenChanged && !detailsChanged) return block;
      changed = true;
      const next: ContentBlock = { ...block };
      if (childrenChanged) {
        if (children?.length) next.children = children;
        else delete next.children;
      }
      if (detailsChanged) delete next.details;
      return next;
    });
  const result = migrate(blocks);
  return changed ? result : blocks;
}
