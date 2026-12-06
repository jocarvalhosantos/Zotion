import { describe, expect, it } from "vitest";
import { pageToMarkdown } from "./pageExport";
import type { Page } from "./model";

const time = "2026-12-06T15:16:12.921Z";
const edited = "2026-12-06T15:18:23.490Z";

const databasePage: Page = {
  id: "db",
  title: "Base de teste",
  icon: "📊",
  parentId: null,
  kind: "database",
  blocks: [],
  rows: [
    {
      id: "r1",
      title: "Linha",
      status: "Not started",
      priority: "Medium",
      dueDate: "",
      assignee: "",
      category: "",
      createdAt: time,
      updatedAt: edited,
    },
  ],
  databaseProperties: [
    { id: "criado", name: "Criado em", type: "Created" },
    { id: "editado", name: "Última edição em", type: "LastEdited" },
  ],
  createdAt: time,
  updatedAt: edited,
};

describe("pageToMarkdown — datas automáticas", () => {
  it("formata Criado em / Última edição em sem 'Invalid Date'", () => {
    const markdown = pageToMarkdown(databasePage);
    expect(markdown).not.toContain("Invalid Date");
    expect(markdown).toContain("Criado em");
    expect(markdown).toContain("Última edição em");
    const row = markdown.split("\n").find((line) => line.startsWith("| Linha")) ?? "";
    expect(row).toContain("06/12/2026");
    expect(row).not.toContain("—");
  });
});
