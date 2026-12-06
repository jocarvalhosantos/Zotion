import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { clearLibraryStore, readLibraryJson, writeLibraryJson } from "./libraryStore";
import { normalizeWorkspace, parseWorkspaceLibrary } from "./workspaces";
import { createInitialWorkspace } from "./model";

describe("libraryStore (IndexedDB)", () => {
  it("retorna nulo quando ainda não há biblioteca salva", async () => {
    expect(await readLibraryJson()).toBeNull();
  });

  it("grava, sobrescreve e limpa o JSON da biblioteca", async () => {
    const first = JSON.stringify({ version: 2, workspaces: [{ id: "w1" }] });
    await writeLibraryJson(first);
    expect(await readLibraryJson()).toBe(first);

    const second = JSON.stringify({ version: 2, workspaces: [{ id: "w1" }, { id: "w2" }] });
    await writeLibraryJson(second);
    expect(await readLibraryJson()).toBe(second);

    await clearLibraryStore();
    expect(await readLibraryJson()).toBeNull();
  });
});

describe("parseWorkspaceLibrary", () => {
  it("aceita o formato v2 normalizando os workspaces", () => {
    const seed = normalizeWorkspace(createInitialWorkspace());
    const json = JSON.stringify({ version: 2, activeWorkspaceId: seed.id, profileName: "Teste", workspaces: [seed] });
    const library = parseWorkspaceLibrary(json);
    expect(library.version).toBe(2);
    expect(library.workspaces).toHaveLength(1);
    expect(library.activeWorkspaceId).toBe(seed.id);
    expect(library.profileName).toBe("Teste");
  });

  it("rejeita JSON inválido e formato incompleto", () => {
    expect(() => parseWorkspaceLibrary("não é json")).toThrow();
    expect(() => parseWorkspaceLibrary(JSON.stringify({ version: 1 }))).toThrow("incompleta");
  });
});
