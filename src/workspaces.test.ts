import { describe, expect, it } from "vitest";
import {
  LIBRARY_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  importWorkspaceLibrary,
  loadWorkspaceLibrary,
  movePageAcrossWorkspaces,
  movePageWithinWorkspace,
  normalizeWorkspace,
  purgePageTree,
  restorePageTree,
  trashPageTree,
} from "./workspaces";
import type { WorkspaceLibrary } from "./workspaces";

const makeRawWorkspace = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  workspaceName: "Teste",
  pages: [
    { id: "p1", title: "Raiz", blocks: [] },
    { id: "p2", title: "Filha", blocks: [], parentId: "p1" },
  ],
  activePageId: "p1",
  favorites: ["p1"],
  theme: "light",
  ...overrides,
});

const fakeStorage = (entries: Record<string, string>) => ({
  getItem: (key: string) => (key in entries ? entries[key] : null),
});

describe("normalizeWorkspace", () => {
  it("rejeita backup incompatível", () => {
    expect(() => normalizeWorkspace({ version: 2, pages: [] })).toThrowError("Formato de workspace incompatível.");
    expect(() => normalizeWorkspace(null)).toThrowError();
  });

  it("aplica padrões seguros às páginas", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace({ pages: [{ id: "p1", blocks: [] }] }));
    const page = workspace.pages[0];
    expect(page.title).toBe("Sem título");
    expect(page.icon).toBe("📄");
    expect(page.kind).toBe("document");
    expect(page.createdAt).toBeTruthy();
    expect(page.updatedAt).toBeTruthy();
  });

  it("preenche createdAt/updatedAt nas linhas de base importada", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace({
      pages: [{ id: "db", title: "Base", kind: "database", blocks: [], rows: [{ id: "r1", title: "Linha" }] }],
    }));
    const row = workspace.pages[0].rows?.[0];
    expect(row?.createdAt).toBeTruthy();
    expect(row?.updatedAt).toBe(row?.createdAt);
  });

  it("rejeita páginas com identificadores repetidos", () => {
    expect(() => normalizeWorkspace(makeRawWorkspace({ pages: [{ id: "p1", blocks: [] }, { id: "p1", blocks: [] }] })))
      .toThrowError("identificadores repetidos");
  });

  it("quebra ciclos de parentesco", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace({
      pages: [
        { id: "p1", blocks: [], parentId: "p2" },
        { id: "p2", blocks: [], parentId: "p1" },
      ],
    }));
    expect(workspace.pages.find((page) => page.id === "p1")?.parentId).toBeNull();
    expect(workspace.pages.find((page) => page.id === "p2")?.parentId).toBe("p1");
  });

  it("retrocede o activePageId quando a ativa não existe", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace({ activePageId: "fantasma" }));
    expect(workspace.activePageId).toBe("p1");
  });
});

describe("loadWorkspaceLibrary", () => {
  it("lê a biblioteca v2 normalizando cada workspace", () => {
    const stored = {
      version: 2,
      activeWorkspaceId: "ws-arquivado",
      profileName: "Jonas",
      workspaces: [makeRawWorkspace({ id: "ws1" }), { ...makeRawWorkspace({ id: "ws-arquivado" }), archivedAt: "2026-01-01T00:00:00.000Z" }],
    };
    const library = loadWorkspaceLibrary(fakeStorage({ [LIBRARY_STORAGE_KEY]: JSON.stringify(stored) }));
    expect(library.profileName).toBe("Jonas");
    expect(library.activeWorkspaceId).toBe("ws1");
    expect(library.workspaces).toHaveLength(2);
  });

  it("migra o storage legado v1", () => {
    const library = loadWorkspaceLibrary(fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(makeRawWorkspace()) }));
    expect(library.version).toBe(2);
    expect(library.workspaces).toHaveLength(1);
    expect(library.profileName).toBe("Você");
  });

  it("rejeita biblioteca v2 incompleta", () => {
    const broken = fakeStorage({ [LIBRARY_STORAGE_KEY]: JSON.stringify({ version: 2, workspaces: [] }) });
    expect(() => loadWorkspaceLibrary(broken)).toThrowError("incompleta");
  });
});

describe("movePageWithinWorkspace", () => {
  it("proíbe mover uma página para dentro de si mesma", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace());
    expect(() => movePageWithinWorkspace(workspace, "p1", "p2", null)).toThrowError("dentro dela mesma");
  });

  it("herda a teamspace do novo pai e exige destino válido", () => {
    const workspace = normalizeWorkspace(makeRawWorkspace({ teamspaces: [{ id: "ts1", name: "Área" }], pages: [
      { id: "p1", title: "Raiz", blocks: [], teamspaceId: "ts1" },
      { id: "p2", title: "Filha", blocks: [], parentId: "p1" },
    ] }));
    const moved = movePageWithinWorkspace(workspace, "p2", "p1", null);
    expect(moved.pages.find((page) => page.id === "p2")?.teamspaceId).toBe("ts1");
    expect(() => movePageWithinWorkspace(workspace, "p2", "fantasma", null)).toThrowError("destino");
  });
});

describe("lixeira e purga", () => {
  const trashed = () => {
    const workspace = normalizeWorkspace(makeRawWorkspace());
    return trashPageTree(workspace, "p1");
  };

  it("envia a árvore inteira para a lixeira e corrige a página ativa", () => {
    const workspace = trashed();
    expect(workspace.pages.every((page) => page.deletedAt)).toBe(true);
    expect(workspace.pages.every((page) => page.deletionGroupId === "p1")).toBe(true);
    expect(workspace.activePageId).toBe("");
  });

  it("restaura a árvore preservando o parentesco", () => {
    const restored = restorePageTree(trashed(), "p1");
    expect(restored.pages.every((page) => !page.deletedAt)).toBe(true);
    expect(restored.pages.find((page) => page.id === "p2")?.parentId).toBe("p1");
    expect(restored.activePageId).toBe("p1");
  });

  it("purga apenas o que está na lixeira e limpa referências", () => {
    const workspace = trashed();
    expect(() => purgePageTree(normalizeWorkspace(makeRawWorkspace()), "p1")).toThrowError("lixeira");
    const { workspace: purged, removed } = purgePageTree(workspace, "p1");
    expect(removed.map((page) => page.id).sort()).toEqual(["p1", "p2"]);
    expect(purged.pages).toHaveLength(0);
    expect(purged.favorites).toEqual([]);
    expect(purged.activePageId).toBe("");
  });
});

describe("movePageAcrossWorkspaces", () => {
  const makeLibrary = (): WorkspaceLibrary => {
    const source = normalizeWorkspace(makeRawWorkspace({ id: "ws1" }));
    const target = normalizeWorkspace(makeRawWorkspace({ id: "ws2", pages: [{ id: "t1", title: "Destino", blocks: [] }] }));
    return { version: 2, activeWorkspaceId: "ws1", profileName: "Você", workspaces: [source, target] };
  };

  it("move a árvore e ativa o workspace de destino", () => {
    const moved = movePageAcrossWorkspaces(makeLibrary(), "ws1", "ws2", "p1", null, null);
    const source = moved.workspaces.find((workspace) => workspace.id === "ws1");
    const target = moved.workspaces.find((workspace) => workspace.id === "ws2");
    expect(source?.pages).toHaveLength(0);
    expect(target?.pages.map((page) => page.id)).toEqual(["t1", "p1", "p2"]);
    expect(target?.activePageId).toBe("p1");
    expect(moved.activeWorkspaceId).toBe("ws2");
  });

  it("bloqueia árvore com link para página fora da transferência", () => {
    const library = makeLibrary();
    const source = library.workspaces.find((workspace) => workspace.id === "ws1")!;
    source.pages = [
      { id: "p1", title: "Raiz", icon: "📄", kind: "document", parentId: null, blocks: [{ id: "b1", type: "pageLink", text: "", targetPageId: "p2" }], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
      { id: "p2", title: "Alvo", icon: "📄", kind: "document", parentId: null, blocks: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
    ];
    expect(() => movePageAcrossWorkspaces(library, "ws1", "ws2", "p1", null, null)).toThrowError("relações ou links");
  });

  it("bloqueia destino com id duplicado e workspace arquivado", () => {
    const library = makeLibrary();
    library.workspaces.find((workspace) => workspace.id === "ws1")!.pages =
      [{ id: "t1", title: "Clonada", blocks: [], parentId: null, icon: "📄", kind: "document", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }];
    expect(() => movePageAcrossWorkspaces(library, "ws1", "ws2", "t1", null, null)).toThrowError("mesmo identificador");
    library.workspaces.find((workspace) => workspace.id === "ws2")!.archivedAt = "2026-01-01T00:00:00.000Z";
    expect(() => movePageAcrossWorkspaces(library, "ws1", "ws2", "t1", null, null)).toThrowError("destino");
  });
});

describe("importWorkspaceLibrary", () => {
  it("importa como workspace novo, sem sobrescrever o existente", () => {
    const existing = normalizeWorkspace(makeRawWorkspace({ id: "ws1" }));
    const library: WorkspaceLibrary = { version: 2, activeWorkspaceId: "ws1", profileName: "Você", workspaces: [existing] };
    const importedLibrary = importWorkspaceLibrary(library, {
      version: 2,
      activeWorkspaceId: "orig",
      profileName: "Outro",
      workspaces: [makeRawWorkspace({ id: "orig" })],
    });
    expect(importedLibrary.workspaces).toHaveLength(2);
    const imported = importedLibrary.workspaces[1];
    expect(imported.id).not.toBe("orig");
    expect(imported.workspaceName).toBe("Teste (importado)");
    expect(imported.pages.map((page) => page.id)).not.toEqual(["p1", "p2"]);
    expect(importedLibrary.activeWorkspaceId).toBe(imported.id);
    expect(importedLibrary.workspaces[0].pages.map((page) => page.id)).toEqual(["p1", "p2"]);
  });

  it("rejeita backup sem workspaces", () => {
    const library: WorkspaceLibrary = { version: 2, activeWorkspaceId: "ws1", profileName: "Você", workspaces: [] };
    expect(() => importWorkspaceLibrary(library, { version: 2, workspaces: [] })).toThrowError("não contém workspaces");
  });
});
