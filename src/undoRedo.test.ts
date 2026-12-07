import { afterEach, describe, expect, test, vi } from "vitest";
import type { ContentBlock } from "./model";
import { flattenBlocks } from "./blockTree";
import { MAX_HISTORY_OPS, diffBlocks, pushStep, redoTop, undoTop } from "./undoRedo";
import type { HistoryStep } from "./undoRedo";

function block(id: string, partial: Partial<ContentBlock> = {}): ContentBlock {
  return { id, type: "paragraph", text: "", ...partial };
}

function simple(): ContentBlock[] {
  return [block("a", { text: "um" }), block("b", { text: "dois" }), block("c", { text: "três" })];
}

function nested(): ContentBlock[] {
  return [
    block("a", { text: "A" }),
    { id: "b", type: "paragraph", text: "B", children: [block("b1", { text: "B1" }), block("b2", { text: "B2" })] },
    block("c", { text: "C" }),
  ];
}

/** Executa um undo completo e espera voltar à árvore original. */
function expectRoundTrip(original: ContentBlock[], next: ContentBlock[]) {
  const ops = diffBlocks(original, next);
  expect(ops.length).toBeGreaterThan(0);
  let stack = pushStep([], ops);
  let result = undoTop(next, stack, []);
  expect(result).not.toBeNull();
  expect(flattenBlocks(result!.blocks).map((item) => [item.id, item.text, item.type, item.children?.length]))
    .toEqual(flattenBlocks(original).map((item) => [item.id, item.text, item.type, item.children?.length]));
  // Redo devolve ao estado novo.
  stack = result!.undo;
  const again = redoTop(result!.blocks, stack, result!.redo);
  expect(again).not.toBeNull();
  expect(flattenBlocks(again!.blocks).map((item) => [item.id, item.text, item.type, item.children?.length]))
    .toEqual(flattenBlocks(next).map((item) => [item.id, item.text, item.type, item.children?.length]));
}

describe("diffBlocks", () => {
  test("sem mudança retorna []", () => {
    expect(diffBlocks(simple(), simple())).toEqual([]);
  });

  test("edição simples vira updateBlock e o undo volta ao original", () => {
    const original = simple();
    const next = original.map((item) => (item.id === "b" ? { ...item, text: "dois*" } : item));
    const ops = diffBlocks(original, next);
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe("updateBlock");
    expectRoundTrip(original, next);
  });

  test("edição em bloco aninhado também vira updateBlock", () => {
    const original = nested();
    const next = original.map((item) => (item.id === "b" ? { ...item, children: item.children!.map((child) => (child.id === "b1" ? { ...child, text: "B1*" } : child)) } : item));
    const ops = diffBlocks(original, next);
    expect(ops[0].kind).toBe("updateBlock");
    expect(ops[0]).toHaveProperty("blockId", "b1");
    expectRoundTrip(original, next);
  });

  test("inserção pura no topo vira insertBlock", () => {
    const original = simple();
    const next = [original[0], block("x", { text: "novo" }), original[1], original[2]];
    const ops = diffBlocks(original, next);
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe("insertBlock");
    expectRoundTrip(original, next);
  });

  test("inserção como filho aninhado round-tripa", () => {
    const original = nested();
    const next = original.map((item) => (item.id === "b" ? { ...item, children: [...item.children!, block("x", { text: "novo" })] } : item));
    expectRoundTrip(original, next);
  });

  test("inserção com flat idêntico ao irmão (filho vs topo) usa snapshot seguro", () => {
    // [a] -> [a(children:[x]] tem flat [a,x] igual a [a,x] no topo: só a
    // comparação estrutural pega a diferença.
    const original = [block("a", { text: "A" })];
    const next = [block("a", { text: "A", children: [block("x", { text: "X" })] })];
    const ops = diffBlocks(original, next);
    expect(ops[0].kind).toBe("replaceBlocks");
    expectRoundTrip(original, next);
  });

  test("remoção pura no topo vira removeBlock", () => {
    const original = simple();
    const next = [original[0], original[2]];
    const ops = diffBlocks(original, next);
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe("removeBlock");
    expectRoundTrip(original, next);
  });

  test("remoção de filho aninhado round-tripa (cair em snapshot, se preciso)", () => {
    const original = nested();
    const next = original.map((item) => (item.id === "b" ? { ...item, children: item.children!.filter((child) => child.id !== "b1") } : item));
    expectRoundTrip(original, next);
  });

  test("mover um bloco no topo vira moveBlock", () => {
    const original = simple();
    const next = [original[2], original[0], original[1]];
    const ops = diffBlocks(original, next);
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe("moveBlock");
    expectRoundTrip(original, next);
  });

  test("mover um filho entre irmãos aninhados round-tripa", () => {
    const original = nested();
    const next = original.map((item) => (item.id === "b" ? { ...item, children: [...item.children!].reverse() } : item));
    const ops = diffBlocks(original, next);
    expect(ops[0].kind).toBe("moveBlock");
    expectRoundTrip(original, next);
  });

  test("dividir bloco em Enter (edição + inserção) round-tripa", () => {
    const original = [block("a", { text: "olá mundo" }), block("b")];
    const next = [block("a", { text: "olá" }), block("x", { text: "mundo" }), block("b")];
    expectRoundTrip(original, next);
  });

  test("colar 3 blocos no meio (inserções encadeadas) round-tripa", () => {
    const original = [block("a"), block("b")];
    const next = [block("a"), block("p1", { text: "1" }), block("p2", { text: "2" }), block("p3", { text: "3" }), block("b")];
    const ops = diffBlocks(original, next);
    expect(ops.map((op) => op.kind)).toEqual(["insertBlock", "insertBlock", "insertBlock"]);
    expectRoundTrip(original, next);
  });

  test("mover + editar juntos (sem forma simples) round-tripa", () => {
    const original = simple();
    const next = [original[2], { ...original[0], text: "um*" }, original[1]];
    expectRoundTrip(original, next);
  });
});

describe("pushStep / coalescing", () => {
  afterEach(() => vi.useRealTimers());

  test("digitação no mesmo bloco em <800ms coalesce em 1 passo", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const empty = [block("a", { text: "" }), block("b")];
    const typed1 = empty.map((item) => (item.id === "a" ? { ...item, text: "o" } : item));
    let stack = pushStep([], diffBlocks(empty, typed1));
    vi.setSystemTime(new Date(1_000_500));
    const typed2 = empty.map((item) => (item.id === "a" ? { ...item, text: "olá" } : item));
    stack = pushStep(stack, diffBlocks(typed1, typed2));
    expect(stack).toHaveLength(1);
    // O "antes" do passo coalescido é o estado ANTES da digitação: um undo só volta ao vazio.
    const result = undoTop(typed2, stack, []);
    expect(result).not.toBeNull();
    expect(flattenBlocks(result!.blocks).find((item) => item.id === "a")?.text).toBe("");
  });

  test("passos fora da janela não coalescem", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const base = simple();
    let stack = pushStep([], diffBlocks(base, base.map((item) => (item.id === "a" ? { ...item, text: "u" } : item))));
    vi.setSystemTime(new Date(1_002_000));
    stack = pushStep(stack, diffBlocks(base.map((item) => (item.id === "a" ? { ...item, text: "u" } : item)), base.map((item) => (item.id === "a" ? { ...item, text: "um" } : item))));
    expect(stack).toHaveLength(2);
  });

  test("edições em blocos diferentes nunca coalescem", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const base = simple();
    let stack = pushStep([], diffBlocks(base, base.map((item) => (item.id === "a" ? { ...item, text: "u" } : item))));
    stack = pushStep(stack, diffBlocks(base.map((item) => (item.id === "a" ? { ...item, text: "u" } : item)), base.map((item) => (item.id === "b" ? { ...item, text: "d" } : item))));
    expect(stack).toHaveLength(2);
  });

  test("limite de " + MAX_HISTORY_OPS + " passos por página", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    const base = simple();
    let stack: HistoryStep[] = [];
    for (let i = 0; i < MAX_HISTORY_OPS + 10; i += 1) {
      // Passo a cada 1s (>800ms) → sem coalescing; só o limite de tamanho.
      stack = pushStep(stack, [{ kind: "updateBlock", at: 1_000_000 + i * 1000, blockId: "a", before: flattenBlocks(base)[0], after: { ...flattenBlocks(base)[0], text: `edição ${i}` } }]);
      vi.setSystemTime(new Date(1_000_000 + i * 1000));
    }
    expect(stack).toHaveLength(MAX_HISTORY_OPS);
  });
});

describe("undoTop / redoTop", () => {
  test("vazio retorna null", () => {
    expect(undoTop(simple(), [], [])).toBeNull();
    expect(redoTop(simple(), [], [])).toBeNull();
  });

  test("sequência: editar, undo, editar outro, redo", () => {
    const base = simple();
    const one = base.map((item) => (item.id === "a" ? { ...item, text: "A1" } : item));
    const two = one.map((item) => (item.id === "b" ? { ...item, text: "B1" } : item));
    let stack = pushStep([], diffBlocks(base, one));
    let result = undoTop(one, stack, []);
    expect(findText(result!.blocks, "a")).toBe("um");
    // novo passo limparia o redo (comportamento do App) — aqui só checo o redo
    stack = result!.undo;
    const redone = redoTop(result!.blocks, stack, result!.redo);
    expect(findText(redone!.blocks, "a")).toBe("A1");
    const pushed = pushStep(redone!.undo, diffBlocks(one, two));
    expect(pushed).toHaveLength(2);
    function findText(blocks: ContentBlock[], id: string): string {
      return flattenBlocks(blocks).find((item) => item.id === id)?.text ?? "";
    }
  });
});
