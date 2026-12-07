import { describe, expect, it } from "vitest";
import {
  evaluateFormula,
  evaluateRollup,
  getRowValue,
  isEmptyValue,
  normalizeStatus,
  parseLocaleNumber,
  propertyDisplayText,
  propertyValueText,
  resolvePropertyByName,
} from "./database";
import type { DatabaseProperty, DatabaseRow, Page } from "./model";

const time = "2026-01-01T00:00:00.000Z";
const makeRow = (overrides: Partial<DatabaseRow> = {}): DatabaseRow => ({
  id: "r0",
  title: "Linha",
  status: "Not started",
  priority: "Medium",
  dueDate: "",
  assignee: "",
  category: "",
  ...overrides,
});
const makePage = (id: string, overrides: Partial<Page> = {}): Page => ({
  id,
  title: "Base",
  icon: "📊",
  parentId: null,
  kind: "database",
  blocks: [],
  createdAt: time,
  updatedAt: time,
  ...overrides,
});

const target = makePage("db2", {
  rows: [
    makeRow({ id: "r1", title: "A", dueDate: "2026-02-01", properties: { qty: 3 } }),
    makeRow({ id: "r2", title: "B", properties: { qty: 5 } }),
  ],
  databaseProperties: [{ id: "qty", name: "Qtd", type: "Number" }],
});
const properties: DatabaseProperty[] = [
  { id: "qty", name: "Qtd", type: "Number" },
  { id: "rel", name: "Relação", type: "Relation", relationDatabaseId: "db2" },
  { id: "roll", name: "Soma", type: "Rollup", rollupRelationPropertyId: "rel", rollupTargetPropertyId: "qty", rollupFunction: "Sum" },
  { id: "rollCount", name: "Contagem", type: "Rollup", rollupRelationPropertyId: "rel", rollupTargetPropertyId: "dueDate", rollupFunction: "Count values" },
];
const linkedRow = makeRow({ properties: { rel: ["r1", "r2"] } });
const rollup = (id: string) => properties.find((property) => property.id === id)!;

describe("getRowValue", () => {
  it("resolve as propriedades embutidas e os campos automáticos", () => {
    const row = makeRow({ title: "T", dueDate: "2026-03-01", createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-06T10:00:00.000Z", properties: { custom: "x" } });
    expect(getRowValue(row, { id: "title", name: "Nome", type: "Text" })).toBe("T");
    expect(getRowValue(row, { id: "dueDate", name: "Prazo", type: "Date" })).toBe("2026-03-01");
    expect(getRowValue(row, { id: "startDate", name: "Início", type: "Date" })).toBeNull();
    expect(getRowValue(row, { id: "criado", name: "Criado em", type: "Created" })).toBe("2026-01-05T10:00:00.000Z");
    expect(getRowValue(row, { id: "editado", name: "Última edição em", type: "LastEdited" })).toBe("2026-01-06T10:00:00.000Z");
    expect(getRowValue(row, { id: "custom", name: "Personalizada", type: "Text" })).toBe("x");
  });
});

describe("evaluateRollup", () => {
  it("soma os valores das linhas vinculadas", () => {
    expect(evaluateRollup(linkedRow, rollup("roll"), properties, [target])).toBe("8");
  });

  it("conta apenas valores preenchidos e trata ausência de vínculo", () => {
    expect(evaluateRollup(linkedRow, rollup("rollCount"), properties, [target])).toBe("1");
    expect(evaluateRollup(makeRow({}), rollup("roll"), properties, [target])).toBe("0");
    expect(evaluateRollup(linkedRow, rollup("roll"), properties, [])).toBe("");
  });
});

describe("evaluateFormula (nível base)", () => {
  it("resolve propriedades, rollups e fórmulas encadeadas", () => {
    const doubled: DatabaseProperty = { id: "doubled", name: "Dobro", type: "Formula", formulaExpression: 'prop("Soma") * 2' };
    const all = [...properties, doubled];
    expect(evaluateFormula(linkedRow, doubled, all, [target])).toEqual({ value: 16 });
  });

  it("detecta dependência circular", () => {
    const a: DatabaseProperty = { id: "a", name: "A", type: "Formula", formulaExpression: 'prop("B")' };
    const b: DatabaseProperty = { id: "b", name: "B", type: "Formula", formulaExpression: 'prop("A")' };
    const result = evaluateFormula(makeRow(), a, [a, b], []);
    expect("error" in result ? result.error : "sem erro").toContain("circular");
  });

  it("relata propriedade inexistente com o nome digitado", () => {
    const formula: DatabaseProperty = { id: "f", name: "F", type: "Formula", formulaExpression: 'prop("Inventado")' };
    const result = evaluateFormula(makeRow(), formula, [formula], []);
    expect("error" in result ? result.error : "sem erro").toContain("Inventado");
  });
});

describe("propertyDisplayText", () => {
  it("mostra o título das linhas relacionadas", () => {
    expect(propertyDisplayText(linkedRow, rollup("rel"), properties, [target])).toBe("A, B");
  });

  it("mostra os campos automáticos formatados e sem data", () => {
    const row = makeRow({ createdAt: time, updatedAt: time, properties: { rel: ["r1"] } });
    const created = propertyDisplayText(row, { id: "criado", name: "Criado em", type: "Created" }, properties, [target]);
    const edited = propertyDisplayText(row, { id: "editado", name: "Última edição em", type: "LastEdited" }, properties, [target]);
    expect(created).not.toBe("—");
    expect(edited).not.toBe("—");
    expect(propertyDisplayText(makeRow(), { id: "criado", name: "Criado em", type: "Created" }, properties, [])).toBe("—");
  });
});

describe("C1 — Intervalo de datas, autor e rollups", () => {
  it("propertyValueText formata o intervalo armazenado como início|fim", () => {
    expect(propertyValueText("2026-02-01|2026-02-10", "DateRange")).toBe("1 de fev. — 10 de fev.");
    expect(propertyValueText("2026-02-01|", "DateRange")).toBe("1 de fev. —");
    expect(propertyValueText("|2026-02-10", "DateRange")).toBe("— 10 de fev.");
    expect(propertyValueText(null, "DateRange")).toBe("");
  });

  it("propertyDisplayText mostra o autor para Criado por / Última edição por", () => {
    const row = makeRow({ createdAt: time, updatedAt: time });
    const createdBy = propertyDisplayText(row, { id: "criadoPor", name: "Criado por", type: "CreatedBy" }, properties, [], "Jonas");
    const editedBy = propertyDisplayText(row, { id: "editadoPor", name: "Última edição por", type: "LastEditedBy" }, properties, [], "Jonas");
    expect(createdBy).toBe("Jonas");
    expect(editedBy).toBe("Jonas");
    expect(propertyDisplayText(row, { id: "criadoPor", name: "Criado por", type: "CreatedBy" }, properties, [])).toBe("Você");
  });

  it("rollup sobre propriedade de intervalo de datas continua funcionando", () => {
    const rangeTarget = makePage("db3", {
      rows: [
        makeRow({ id: "a1", title: "A", properties: { janela: "2026-02-01|2026-02-10" } }),
        makeRow({ id: "a2", title: "B" }),
      ],
      databaseProperties: [{ id: "janela", name: "Janela", type: "DateRange" }],
    });
    const rangeProps: DatabaseProperty[] = [
      { id: "rel3", name: "Relação", type: "Relation", relationDatabaseId: "db3" },
      { id: "rollJanela", name: "Janelas", type: "Rollup", rollupRelationPropertyId: "rel3", rollupTargetPropertyId: "janela", rollupFunction: "Count values" },
    ];
    const rangeRow = makeRow({ properties: { rel3: ["a1", "a2"] } });
    expect(evaluateRollup(rangeRow, rangeProps[1], rangeProps, [rangeTarget])).toBe("1");
    const showAll: DatabaseProperty = { id: "showJanela", name: "Tudo", type: "Rollup", rollupRelationPropertyId: "rel3", rollupTargetPropertyId: "janela", rollupFunction: "Count all" };
    expect(evaluateRollup(rangeRow, showAll, rangeProps, [rangeTarget])).toBe("2");
  });
});

describe("utilidades", () => {
  it("parseLocaleNumber entende o formato pt-BR", () => {
    expect(parseLocaleNumber("1.234,56")).toBeCloseTo(1234.56);
    expect(parseLocaleNumber("12,5")).toBeCloseTo(12.5);
    expect(parseLocaleNumber("1.234")).toBe(1234);
    expect(parseLocaleNumber("75%")).toBe(75);
    expect(Number.isNaN(parseLocaleNumber(""))).toBe(true);
  });

  it("resolvePropertyByName ignora maiúsculas e espaços", () => {
    expect(resolvePropertyByName(properties, "  Soma ")?.id).toBe("roll");
    expect(resolvePropertyByName(properties, "inexistente")).toBeUndefined();
  });

  it("isEmptyValue considera vazio nulo, texto vazio e lista vazia", () => {
    expect(isEmptyValue(null)).toBe(true);
    expect(isEmptyValue("")).toBe(true);
    expect(isEmptyValue([])).toBe(true);
    expect(isEmptyValue(0)).toBe(false);
    expect(isEmptyValue(false)).toBe(false);
  });
});

describe("normalizeStatus", () => {
  it("mantém os status conhecidos", () => {
    expect(normalizeStatus("Not started")).toBe("Not started");
    expect(normalizeStatus("In progress")).toBe("In progress");
    expect(normalizeStatus("Done")).toBe("Done");
  });

  it("rejeita valores estranhos (regressão: MouseEvent usado como status no estado vazio)", () => {
    expect(normalizeStatus({ type: "click", target: {}, preventDefault() {} })).toBe("Not started");
    expect(normalizeStatus(undefined)).toBe("Not started");
    expect(normalizeStatus(null)).toBe("Not started");
    expect(normalizeStatus("")).toBe("Not started");
    expect(normalizeStatus("Status desconhecido")).toBe("Not started");
    expect(normalizeStatus(42)).toBe("Not started");
  });
});

describe("G4 — rollup sobre rollup/fórmula e relações em fórmulas", () => {
  const db3 = makePage("db3", {
    rows: [
      makeRow({ id: "x1", title: "X1", properties: { val: 10 } }),
      makeRow({ id: "x2", title: "X2", properties: { val: 20 } }),
    ],
    databaseProperties: [{ id: "val", name: "Valor", type: "Number" }],
  });
  const db2Props: DatabaseProperty[] = [
    { id: "qty", name: "Qtd", type: "Number" },
    { id: "rel2", name: "Vínculos", type: "Relation", relationDatabaseId: "db3" },
    { id: "qroll", name: "Soma Vínculos", type: "Rollup", rollupRelationPropertyId: "rel2", rollupTargetPropertyId: "val", rollupFunction: "Sum" },
    { id: "double", name: "Dobro", type: "Formula", formulaExpression: 'prop("Qtd") * 2' },
  ];
  const db2 = makePage("db2b", {
    rows: [
      makeRow({ id: "r1", title: "A", properties: { rel2: ["x1", "x2"], qty: 3 } }),
      makeRow({ id: "r2", title: "B", properties: { rel2: ["x2"], qty: 5 } }),
    ],
    databaseProperties: db2Props,
  });
  const mainProps: DatabaseProperty[] = [
    { id: "rel", name: "Itens", type: "Relation", relationDatabaseId: "db2b" },
    { id: "outer", name: "Soma Total", type: "Rollup", rollupRelationPropertyId: "rel", rollupTargetPropertyId: "qroll", rollupFunction: "Sum" },
    { id: "outerF", name: "Soma dos Dobros", type: "Rollup", rollupRelationPropertyId: "rel", rollupTargetPropertyId: "double", rollupFunction: "Sum" },
  ];
  const row = makeRow({ properties: { rel: ["r1", "r2"] } });
  const pages = [db2, db3];

  it("soma um rollup da base relacionada (rollup sobre rollup)", () => {
    expect(evaluateRollup(row, mainProps.find((p) => p.id === "outer")!, mainProps, pages)).toBe("50");
  });

  it("soma uma fórmula da base relacionada (rollup sobre fórmula)", () => {
    expect(evaluateRollup(row, mainProps.find((p) => p.id === "outerF")!, mainProps, pages)).toBe("16");
  });

  it("resolve a relação como registros de linha nas fórmulas", () => {
    const all = [...mainProps];
    const evaluate = (expression: string) => {
      const result = evaluateFormula(row, { id: "f", name: "F", type: "Formula", formulaExpression: expression }, all, pages);
      expect(result).not.toHaveProperty("error");
      return (result as { value: unknown }).value;
    };
    expect(evaluate('reduce(prop("Itens"), "Qtd", "sum")')).toBe(8);
    expect(evaluate('map(prop("Itens"), "Nome")')).toEqual(["A", "B"]);
    expect(evaluate('length(filter(prop("Itens"), "Qtd", ">", 4))')).toBe(1);
    expect(evaluate('reduce(prop("Itens"), "Soma Vínculos", "max")')).toBe(30);
  });
});
