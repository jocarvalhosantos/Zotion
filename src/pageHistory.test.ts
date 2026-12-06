import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { deletePageRevisions, listPageRevisions, MAX_PAGE_REVISIONS, savePageRevision, transferPageRevisions } from "./pageHistory";
import type { Page } from "./model";

const time = "2026-01-01T00:00:00.000Z";
const makePage = (id: string, text = ""): Page => ({
  id,
  title: "Título",
  icon: "📄",
  parentId: null,
  kind: "document",
  blocks: [{ id: `block-${id}`, type: "paragraph", text }],
  createdAt: time,
  updatedAt: time,
});

describe("savePageRevision / listPageRevisions", () => {
  it("salva versões distintas em ordem mais recente primeiro", async () => {
    await savePageRevision("ws1", makePage("p1", "v1"), "Primeira edição");
    await savePageRevision("ws1", makePage("p1", "v2"), "Segunda edição");
    const revisions = await listPageRevisions("ws1", "p1");
    expect(revisions).toHaveLength(2);
    expect(revisions[0].reason).toBe("Segunda edição");
    expect(revisions[0].snapshot.blocks[0].text).toBe("v2");
    expect(revisions[1].reason).toBe("Primeira edição");
  });

  it("ignora nova versão com conteúdo idêntico à mais recente", async () => {
    await savePageRevision("ws1", makePage("p2", "mesmo"), "a");
    await savePageRevision("ws1", makePage("p2", "mesmo"), "b");
    const revisions = await listPageRevisions("ws1", "p2");
    expect(revisions).toHaveLength(1);
    expect(revisions[0].reason).toBe("a");
  });

  it("limita cada página a 20 versões, mantendo as mais novas", async () => {
    for (let index = 1; index <= MAX_PAGE_REVISIONS + 5; index += 1) {
      await savePageRevision("ws1", makePage("p3", `conteúdo ${index}`), `v${index}`);
    }
    const revisions = await listPageRevisions("ws1", "p3");
    expect(revisions).toHaveLength(MAX_PAGE_REVISIONS);
    expect(revisions[0].reason).toBe(`v${MAX_PAGE_REVISIONS + 5}`);
    expect(revisions.at(-1)?.reason).toBe("v6");
  });

  it("isola revisões por workspace e por página", async () => {
    await savePageRevision("ws1", makePage("p4", "a"), "x");
    await savePageRevision("ws2", makePage("p4", "b"), "y");
    expect(await listPageRevisions("ws1", "p4")).toHaveLength(1);
    expect(await listPageRevisions("ws2", "p4")).toHaveLength(1);
    expect((await listPageRevisions("ws1", "p4"))[0].snapshot.blocks[0].text).toBe("a");
  });

  it("exige identificador de página", async () => {
    await expect(savePageRevision("ws1", makePage("", "x"))).rejects.toThrowError();
  });
});

describe("deletePageRevisions", () => {
  it("remove apenas as revisões da página indicada", async () => {
    await savePageRevision("ws1", makePage("p5", "a"), "x");
    await savePageRevision("ws1", makePage("p6", "b"), "y");
    await deletePageRevisions("ws1", "p5");
    expect(await listPageRevisions("ws1", "p5")).toHaveLength(0);
    expect(await listPageRevisions("ws1", "p6")).toHaveLength(1);
  });
});

describe("transferPageRevisions", () => {
  it("move o histórico junto com a árvore para outro workspace", async () => {
    await savePageRevision("ws1", makePage("p7", "a"), "x");
    await savePageRevision("ws1", makePage("p7", "b"), "y");
    await transferPageRevisions("ws1", "ws2", ["p7"]);
    expect(await listPageRevisions("ws1", "p7")).toHaveLength(0);
    const moved = await listPageRevisions("ws2", "p7");
    expect(moved).toHaveLength(2);
    expect(moved.every((revision) => revision.workspaceId === "ws2")).toBe(true);
  });

  it("é inofensivo com a mesma origem e destino", async () => {
    await savePageRevision("ws1", makePage("p8", "a"), "x");
    await transferPageRevisions("ws1", "ws1", ["p8"]);
    expect(await listPageRevisions("ws1", "p8")).toHaveLength(1);
  });
});
