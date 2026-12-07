import { describe, expect, test } from "vitest";
import type { ContentBlock } from "./model";
import {
  blockDepth,
  cloneBlock,
  findBlock,
  findBlockPath,
  findParent,
  flattenBlocks,
  indentBlockInTree,
  insertBlockInTree,
  migrateBlockTree,
  moveSiblingInTree,
  outdentBlockInTree,
  reidBlock,
  removeBlockInTree,
  replaceBlocksInTree,
  siblingsAtPath,
  updateBlockInTree,
} from "./blockTree";

function block(id: string, partial: Partial<ContentBlock> = {}): ContentBlock {
  return { id, type: "paragraph", text: "", ...partial };
}

function tree(): ContentBlock[] {
  return [
    block("a", { text: "A" }),
    {
      id: "b", type: "paragraph", text: "B",
      children: [block("b1", { text: "B1" }), { id: "b2", type: "paragraph", text: "B2", children: [block("b2a", { text: "B2a" })] }],
    },
    block("c", { text: "C" }),
  ];
}

describe("flattenBlocks", () => {
  test("ordem de leitura (DFS, pai antes dos filhos)", () => {
    expect(flattenBlocks(tree()).map((item) => item.id)).toEqual(["a", "b", "b1", "b2", "b2a", "c"]);
  });
});

describe("busca por id", () => {
  test("findBlockPath em qualquer profundidade", () => {
    expect(findBlockPath(tree(), "b2a")).toEqual([1, 1, 0]);
    expect(findBlockPath(tree(), "a")).toEqual([0]);
    expect(findBlockPath(tree(), "inexistente")).toBeNull();
  });

  test("findBlock encontra o bloco aninhado", () => {
    expect(findBlock(tree(), "b2a")?.text).toBe("B2a");
  });

  test("findParent", () => {
    expect(findParent(tree(), "b1")?.id).toBe("b");
    expect(findParent(tree(), "b2a")?.id).toBe("b2");
    expect(findParent(tree(), "a")).toBeNull();
  });

  test("blockDepth", () => {
    expect(blockDepth(tree(), "a")).toBe(0);
    expect(blockDepth(tree(), "b1")).toBe(1);
    expect(blockDepth(tree(), "b2a")).toBe(2);
  });
});

describe("updateBlockInTree", () => {
  test("atualiza bloco aninhado sem tocar nos irmãos", () => {
    const next = updateBlockInTree(tree(), "b2a", { text: "editado" });
    expect(findBlock(next, "b2a")?.text).toBe("editado");
    expect(findBlock(next, "b1")?.text).toBe("B1");
  });
});

describe("insertBlockInTree", () => {
  test("insere como irmão seguinte de um bloco aninhado", () => {
    const next = insertBlockInTree(tree(), block("novo", { text: "novo" }), "b1");
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "b1", "novo", "b2", "b2a", "c"]);
  });

  test("afterId = null insere no início do topo", () => {
    const next = insertBlockInTree(tree(), block("topo"), null);
    expect(flattenBlocks(next).map((item) => item.id)[0]).toBe("topo");
  });
});

describe("removeBlockInTree", () => {
  test("remove a subárvore inteira", () => {
    const next = removeBlockInTree(tree(), "b");
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "c"]);
  });

  test("remove um filho sem afetar o pai", () => {
    const next = removeBlockInTree(tree(), "b1");
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "b2", "b2a", "c"]);
  });
});

describe("indent / outdent", () => {
  test("indent vira último filho do irmão anterior", () => {
    const next = indentBlockInTree(tree(), "c");
    expect(findParent(next, "c")?.id).toBe("b");
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "b1", "b2", "b2a", "c"]);
  });

  test("indent sem irmão anterior é no-op", () => {
    const t = tree();
    expect(indentBlockInTree(t, "a")).toBe(t);
  });

  test("outdent sobe um nível e vira irmão seguinte do pai", () => {
    const next = outdentBlockInTree(tree(), "b2a");
    expect(findParent(next, "b2a")?.id).toBe("b");
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "b1", "b2", "b2a", "c"]);
  });

  test("outdent no topo é no-op", () => {
    const t = tree();
    expect(outdentBlockInTree(t, "a")).toBe(t);
  });
});

describe("moveSiblingInTree", () => {
  test("move dentro da própria lista de irmãos", () => {
    const next = moveSiblingInTree(tree(), "b1", 1);
    expect(findParent(next, "b1")?.id).toBe("b");
    const b = findBlock(next, "b")!;
    expect(b.children?.map((item) => item.id)).toEqual(["b2", "b1"]);
  });

  test("não move além dos limites", () => {
    const t = tree();
    expect(moveSiblingInTree(t, "a", -1)).toBe(t);
    expect(moveSiblingInTree(t, "c", 99)).toBe(t);
  });
});

describe("replaceBlocksInTree", () => {
  test("substitui um bloco por uma sequência", () => {
    const next = replaceBlocksInTree(tree(), "b1", [block("x"), block("y")]);
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "x", "y", "b2", "b2a", "c"]);
  });

  test("substitui bloco aninhado na subárvore correta", () => {
    const next = replaceBlocksInTree(tree(), "b2a", [block("x")]);
    expect(flattenBlocks(next).map((item) => item.id)).toEqual(["a", "b", "b1", "b2", "x", "c"]);
  });
});

describe("cloneBlock / reidBlock", () => {
  test("cloneBlock é profundo (mutação do clone não afeta o original)", () => {
    const original = tree();
    const copy = cloneBlock(original[1]);
    copy.children![0].text = "mutado";
    expect(original[1].children![0].text).toBe("B1");
  });

  test("reidBlock gera ids novos em toda a subárvore", () => {
    let counter = 0;
    const make = (prefix: string) => `${prefix}-${counter++}`;
    const copy = reidBlock(tree()[1], make);
    const ids = new Set(flattenBlocks([copy]).map((item) => item.id));
    for (const original of flattenBlocks(tree())) {
      expect(ids.has(original.id)).toBe(false);
    }
    expect(flattenBlocks([copy]).length).toBe(4);
  });
});

describe("migrateBlockTree", () => {
  test("toggle com details (string) vira filho parágrafo e perde details", () => {
    const legacy = [block("t", { type: "toggle", text: "Título", details: "conteúdo antigo" })];
    const next = migrateBlockTree(legacy);
    const toggle = findBlock(next, "t")!;
    expect(toggle.details).toBeUndefined();
    expect(toggle.children?.[0].text).toBe("conteúdo antigo");
    expect(toggle.children?.[0].type).toBe("paragraph");
  });

  test("é idempotente (correr de novo não altera o conteúdo)", () => {
    const migrated = migrateBlockTree([block("t", { type: "toggle", text: "Título", details: "x" })]);
    const again = migrateBlockTree(migrated);
    expect(flattenBlocks(again).map((item) => [item.id, item.text, item.type])).toEqual(
      flattenBlocks(migrated).map((item) => [item.id, item.text, item.type]),
    );
    expect(findBlock(again, "t")?.details).toBeUndefined();
  });

  test("não duplica conteúdo quando o toggle já tem children", () => {
    const withChildren = [block("t", { type: "toggle", text: "Título", children: [block("c1", { text: "criança" })] })];
    const next = migrateBlockTree(withChildren);
    const toggle = findBlock(next, "t")!;
    expect(toggle.children?.map((item) => item.id)).toEqual(["c1"]);
  });
});

describe("siblingsAtPath", () => {
  test("retorna a lista de irmãos na profundidade pedida", () => {
    expect(siblingsAtPath(tree(), [])?.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(siblingsAtPath(tree(), [1])?.map((item) => item.id)).toEqual(["b1", "b2"]);
    expect(siblingsAtPath(tree(), [1, 1])?.map((item) => item.id)).toEqual(["b2a"]);
    expect(siblingsAtPath(tree(), [9])).toBeNull();
  });
});
