import { evaluateFormula as evaluateFormulaExpression, formatFormulaValue } from "./formulas";
import type { FormulaEvaluation, FormulaValue } from "./formulas";
import { STATUS_OPTIONS } from "./model";
import type { DatabaseProperty, DatabasePropertyType, DatabasePropertyValue, DatabaseRow, Page, RollupFunction, TaskStatus } from "./model";

/** Propriedades fixas de toda base de dados. As demais vivem em `Page.databaseProperties`. */
export const BUILTIN_DATABASE_PROPERTIES: DatabaseProperty[] = [
  { id: "title", name: "Nome", type: "Text" },
  { id: "status", name: "Status", type: "Select" },
  { id: "priority", name: "Prioridade", type: "Select" },
  { id: "startDate", name: "Início", type: "Date" },
  { id: "dueDate", name: "Prazo", type: "Date" },
  { id: "assignee", name: "Responsável", type: "Person" },
  { id: "category", name: "Categoria", type: "Text" },
];

export const ROLLUP_NUMERIC_FUNCTIONS: RollupFunction[] = ["Count all", "Count values", "Count unique values", "Count empty", "Count not empty", "Percent empty", "Percent not empty", "Sum", "Average", "Median", "Min", "Max", "Range"];

/** Defensivo: só aceita um dos status conhecidos, qualquer outra coisa vira "Not started". */
export function normalizeStatus(value: unknown): TaskStatus {
  return typeof value === "string" && (STATUS_OPTIONS as readonly string[]).includes(value) ? (value as TaskStatus) : "Not started";
}

export function formatDate(value: string): string {
  if (!value) return "Sem data";
  const date = new Date(`${value}T12:00:00`);
  return date.toLocaleDateString("pt-BR", { month: "short", day: "numeric" });
}

/** Formata um timestamp ISO (Criado em / Última edição em) para exibição. */
export function formatDateTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function propertyValueText(value: DatabasePropertyValue, type: DatabasePropertyType): string {
  if (value === null || value === "") return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "number") return value.toLocaleString("pt-BR");
  if (type === "Date") return formatDate(value);
  return value;
}

export function getRowValue(row: DatabaseRow, property: DatabaseProperty): DatabasePropertyValue {
  switch (property.id) {
    case "title": return row.title;
    case "status": return row.status;
    case "priority": return row.priority;
    case "startDate": return row.startDate || null;
    case "dueDate": return row.dueDate || null;
    case "assignee": return row.assignee || null;
    case "category": return row.category || null;
  }
  if (property.type === "Created") return row.createdAt || null;
  if (property.type === "LastEdited") return row.updatedAt || null;
  return row.properties?.[property.id] ?? null;
}

export function isEmptyValue(value: DatabasePropertyValue): boolean {
  return value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

export function resolvePropertyByName(properties: DatabaseProperty[], name: string): DatabaseProperty | undefined {
  const normalized = name.trim().toLocaleLowerCase("pt-BR");
  return properties.find((candidate) => candidate.name.toLocaleLowerCase("pt-BR") === normalized);
}

export function parseLocaleNumber(value: string | number): number {
  if (typeof value === "number") return value;
  const normalized = value.trim().replace(/%$/, "");
  if (!normalized) return Number.NaN;
  if (normalized.includes(",")) return Number(normalized.replace(/\./g, "").replace(",", "."));
  const thousandsGrouped = /^-?\d{1,3}(?:\.\d{3})+$/.test(normalized);
  return Number(thousandsGrouped ? normalized.replace(/\./g, "") : normalized);
}

export function isNumericProperty(property: DatabaseProperty): boolean {
  return property.type === "Number" || (property.type === "Rollup" && ROLLUP_NUMERIC_FUNCTIONS.includes(property.rollupFunction ?? "Count all"));
}

function rollupTargetProperties(targetPage: Page): DatabaseProperty[] {
  return [
    ...BUILTIN_DATABASE_PROPERTIES,
    ...(targetPage.databaseProperties ?? []).filter((candidate) => candidate.type !== "Relation" && candidate.type !== "Rollup" && candidate.type !== "Formula"),
  ];
}

/** Calcula o valor exibido de um rollup a partir das linhas vinculadas da base relacionada. */
export function evaluateRollup(row: DatabaseRow, property: DatabaseProperty, properties: DatabaseProperty[], allPages: Page[]): string {
  const relationProperty = properties.find((candidate) => candidate.id === property.rollupRelationPropertyId && candidate.type === "Relation");
  if (!relationProperty) return "";
  const targetPage = allPages.find((candidate) => candidate.id === relationProperty.relationDatabaseId && candidate.kind === "database");
  if (!targetPage) return "";
  const relationValue = row.properties?.[relationProperty.id] ?? null;
  const linkedIds = Array.isArray(relationValue) ? relationValue : typeof relationValue === "string" ? [relationValue] : [];
  const linkedRows = (targetPage.rows ?? []).filter((targetRow) => linkedIds.includes(targetRow.id));
  const calculation = property.rollupFunction ?? "Count all";
  if (calculation === "Show original") return linkedRows.map((linkedRow) => linkedRow.title || "Sem título").join(", ");

  const targetProperty = rollupTargetProperties(targetPage).find((candidate) => candidate.id === property.rollupTargetPropertyId);
  if (!targetProperty) return "";
  const values = linkedRows.map((linkedRow) => getRowValue(linkedRow, targetProperty));
  const populatedValues = values.filter((value) => !isEmptyValue(value));
  const flattenedValues = populatedValues.flatMap((value) => Array.isArray(value) ? value : value === null ? [] : [value]);
  const uniqueValues = [...new Map(flattenedValues.map((value) => [`${typeof value}:${String(value)}`, value])).values()];
  const displayValues = (items: Array<string | number | boolean>) => items.map((value) => propertyValueText(value, targetProperty.type)).join(", ");
  const numericValues = populatedValues.filter((value): value is number => typeof value === "number");
  const sortedNumbers = [...numericValues].sort((a, b) => a - b);
  const dateValues = populatedValues.filter((value): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value)));
  const sortedDates = [...dateValues].sort();
  const emptyCount = values.length - populatedValues.length;
  const numberResult = (value: number) => Number.isInteger(value) ? value.toLocaleString("pt-BR") : value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

  if (calculation === "Show unique values") return displayValues(uniqueValues);
  if (calculation === "Count all") return numberResult(values.length);
  if (calculation === "Count values" || calculation === "Count not empty") return numberResult(populatedValues.length);
  if (calculation === "Count unique values") return numberResult(uniqueValues.length);
  if (calculation === "Count empty") return numberResult(emptyCount);
  if (calculation === "Percent empty") return `${numberResult(values.length ? emptyCount / values.length * 100 : 0)}%`;
  if (calculation === "Percent not empty") return `${numberResult(values.length ? populatedValues.length / values.length * 100 : 0)}%`;
  if (calculation === "Sum") return numberResult(numericValues.reduce((sum, value) => sum + value, 0));
  if (calculation === "Average") return numberResult(numericValues.length ? numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length : 0);
  if (calculation === "Median") {
    if (sortedNumbers.length === 0) return "0";
    const middle = Math.floor(sortedNumbers.length / 2);
    return numberResult(sortedNumbers.length % 2 ? sortedNumbers[middle] : (sortedNumbers[middle - 1] + sortedNumbers[middle]) / 2);
  }
  if (calculation === "Min") return numberResult(sortedNumbers[0] ?? 0);
  if (calculation === "Max") return numberResult(sortedNumbers.at(-1) ?? 0);
  if (calculation === "Range") return numberResult((sortedNumbers.at(-1) ?? 0) - (sortedNumbers[0] ?? 0));
  if (calculation === "Earliest date") return sortedDates[0] ? propertyValueText(sortedDates[0], "Date") : "";
  if (calculation === "Latest date") return sortedDates.at(-1) ? propertyValueText(sortedDates.at(-1)!, "Date") : "";
  if (calculation === "Date range") {
    if (sortedDates.length === 0) return "";
    const elapsedDays = Math.round((Date.parse(sortedDates.at(-1)!) - Date.parse(sortedDates[0])) / 86400000);
    return `${numberResult(elapsedDays)} ${elapsedDays === 1 ? "dia" : "dias"}`;
  }
  return "";
}

/** Avalia a fórmula de uma propriedade para uma linha, resolvendo referências a outras propriedades (inclui rollups). */
export function evaluateFormula(row: DatabaseRow, property: DatabaseProperty, properties: DatabaseProperty[], allPages: Page[], stack: string[] = []): FormulaEvaluation {
  if (stack.includes(property.id)) return { error: "Dependência circular entre fórmulas." };
  if (!property.formulaExpression?.trim()) return { value: null };
  const nextStack = [...stack, property.id];
  return evaluateFormulaExpression(property.formulaExpression, (name): FormulaValue => {
    const target = resolvePropertyByName(properties, name);
    if (!target) throw new Error(`A propriedade “${name}” não existe nesta base.`);
    if (target.type === "Formula") {
      const result = evaluateFormula(row, target, properties, allPages, nextStack);
      if ("error" in result) throw new Error(result.error);
      return result.value;
    }
    if (target.type === "Rollup") {
      const value = evaluateRollup(row, target, properties, allPages);
      if (ROLLUP_NUMERIC_FUNCTIONS.includes(target.rollupFunction ?? "Count all")) {
        const number = parseLocaleNumber(value);
        return Number.isNaN(number) ? null : number;
      }
      return value;
    }
    return getRowValue(row, target);
  });
}

export function formulaToDatabaseValue(value: FormulaValue): DatabasePropertyValue {
  if (Array.isArray(value)) {
    const flattened: FormulaValue[] = [];
    const addValues = (items: FormulaValue[]) => {
      for (const item of items) {
        if (Array.isArray(item)) addValues(item);
        else flattened.push(item);
      }
    };
    addValues(value);
    return flattened.map((item) => formatFormulaValue(item));
  }
  return value;
}

/** Texto exibido de uma propriedade (relação, rollup, fórmula, criado em / última edição e campos comuns). */
export function propertyDisplayText(row: DatabaseRow, property: DatabaseProperty, properties: DatabaseProperty[], allPages: Page[]): string {
  const value = getRowValue(row, property);
  if (property.type === "Relation") {
    const targetPage = allPages.find((candidate) => candidate.id === property.relationDatabaseId);
    const ids = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
    return ids.map((id) => targetPage?.rows?.find((targetRow) => targetRow.id === id)?.title ?? "").filter(Boolean).join(", ");
  }
  if (property.type === "Rollup") return evaluateRollup(row, property, properties, allPages);
  if (property.type === "Formula") {
    const result = evaluateFormula(row, property, [...BUILTIN_DATABASE_PROPERTIES, ...properties], allPages);
    return "error" in result ? `Erro: ${result.error}` : formatFormulaValue(result.value);
  }
  if (property.type === "Created") return formatDateTime(row.createdAt);
  if (property.type === "LastEdited") return formatDateTime(row.updatedAt);
  return propertyValueText(value, property.type);
}
