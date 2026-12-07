// @vitest-environment jsdom
// C2: página pública por snapshot — token, publicação, leitura e revogação no IndexedDB.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { deletePublicSnapshot } from "./libraryStore";
import { generatePublicToken, listPublicPages, publicUrlFor, publishPageSnapshot, readPublicSnapshot, revokePublicPage } from "./publicShare";
import type { Page } from "./model";

const time = "2026-12-07T12:00:00.000Z";

const publicPage: Page = {
  id: "p-publica",
  title: "Guia público",
  icon: "🌐",
  parentId: null,
  kind: "document",
  blocks: [
    { id: "b1", type: "heading2", text: "Visão geral" },
    { id: "b2", type: "paragraph", text: "Conteúdo visível sem a interface do Zotion." },
  ],
  createdAt: time,
  updatedAt: time,
};

beforeEach(async () => {
  for (const item of await listPublicPages()) await deletePublicSnapshot(item.token);
});

describe("generatePublicToken", () => {
  it("gera 32 hex no mesmo formato do ID de página na URL do Notion", () => {
    const token = generatePublicToken();
    expect(token).toMatch(/^[a-f0-9]{32}$/);
  });

  it("produz tokens distintos", () => {
    expect(new Set(Array.from({ length: 50 }, () => generatePublicToken())).size).toBe(50);
  });
});

describe("publicUrlFor", () => {
  it("monta a rota #/public/<token> na origem atual", () => {
    expect(publicUrlFor("abc123")).toBe(`${window.location.origin}${window.location.pathname}#/public/abc123`);
  });
});

describe("publishPageSnapshot / readPublicSnapshot", () => {
  it("publica, lê de volta e lista o snapshot", async () => {
    const { token, url } = await publishPageSnapshot(publicPage, [publicPage], "ws1");
    expect(url.endsWith("#/public/" + token)).toBe(true);

    const snapshot = await readPublicSnapshot(token);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.title).toBe("Guia público");
    expect(snapshot?.pageId).toBe("p-publica");
    expect(snapshot?.workspaceId).toBe("ws1");
    expect(snapshot?.html).toContain("<title>Guia público — Zotion</title>");
    expect(snapshot?.html).toContain("Conteúdo visível sem a interface do Zotion.");
    expect(snapshot?.html).not.toContain("<script");

    const list = await listPublicPages();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ token, title: "Guia público", pageId: "p-publica" });
  });

  it("retorna null para token inexistente e para registro corrompido", async () => {
    expect(await readPublicSnapshot("0".repeat(32))).toBeNull();
    const { writePublicSnapshotJson } = await import("./libraryStore");
    const broken = "f".repeat(32);
    await writePublicSnapshotJson(broken, "isso não é JSON");
    expect(await readPublicSnapshot(broken)).toBeNull();
    await deletePublicSnapshot(broken);
  });
});

describe("revokePublicPage", () => {
  it("revoga o link e a lista fica vazia", async () => {
    const { token } = await publishPageSnapshot(publicPage, [publicPage], "ws1");
    expect(await readPublicSnapshot(token)).not.toBeNull();

    await revokePublicPage(token);
    expect(await readPublicSnapshot(token)).toBeNull();
    expect(await listPublicPages()).toHaveLength(0);
  });
});
