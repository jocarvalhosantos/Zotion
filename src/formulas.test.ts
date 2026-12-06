import { describe, expect, it } from "vitest";
import { evaluateFormula, formatFormulaValue, validateFormula } from "./formulas";
import type { FormulaValue } from "./formulas";

const valueOf = (expression: string, resolve: (name: string) => FormulaValue = () => null) => evaluateFormula(expression, resolve);
const value = (expression: string, resolve?: (name: string) => FormulaValue) => {
  const result = valueOf(expression, resolve);
  if ("error" in result) throw new Error(result.error);
  return result.value;
};
const errorOf = (expression: string, resolve?: (name: string) => FormulaValue) => {
  const result = valueOf(expression, resolve);
  if (!("error" in result)) throw new Error(`Esperava erro para “${expression}”, obtido ${String(result.value)}`);
  return result.error;
};

describe("evaluateFormula — operadores", () => {
  it("respeita precedência aritmética e exponenciação", () => {
    expect(value("2 + 3 * 2")).toBe(8);
    expect(value("2 + 3 ^ 2")).toBe(11);
    expect(value("2 ^ 10")).toBe(1024);
    expect(value("10 % 3")).toBe(1);
    expect(value("-4 + 2")).toBe(-2);
  });

  it("concatena quando há texto no somatório", () => {
    expect(value('"olá" + " " + "mundo"')).toBe("olá mundo");
    expect(value('"2" + 3')).toBe("23");
  });

  it("compara números e textos", () => {
    expect(value("10 > 9")).toBe(true);
    expect(value('10 >= 9 && 1 < 2')).toBe(true);
    expect(value('"b" > "a"')).toBe(true);
    expect(value('[1, 2] == [1, 2]')).toBe(true);
    expect(value("[1, 2] != [1, 3]")).toBe(true);
  });

  it("suporta ternário, and, or e not", () => {
    expect(value("1 > 2 ? \"a\" : \"b\"")).toBe("b");
    expect(value("true and false")).toBe(false);
    expect(value("true || false")).toBe(true);
    expect(value("!false")).toBe(true);
  });

  it("relaciona propriedades via prop()", () => {
    const resolve = (name: string) => {
      if (name === "Valor") return 5;
      throw new Error(`A propriedade “${name}” não existe nesta base.`);
    };
    expect(value('prop("Valor") * 2', resolve)).toBe(10);
    expect(value('prop("Valor") + 1', resolve)).toBe(6);
    expect(errorOf('prop("Ausente")', resolve)).toContain("Ausente");
  });
});

describe("evaluateFormula — funções", () => {
  it("lógica e texto", () => {
    expect(value("if(true, 1, 2)")).toBe(1);
    expect(value("if(false, 1, 2)")).toBe(2);
    expect(value("ifs(false, 1, false, 2, 3)")).toBe(3);
    expect(value("empty(0)")).toBe(true);
    expect(value('empty("")')).toBe(true);
    expect(value("empty(1)")).toBe(false);
    expect(value('length("abc")')).toBe(3);
    expect(value('substring("hello", 1, 3)')).toBe("el");
    expect(value('replace("a-b", "-", "/")')).toBe("a/b");
    expect(value('upper("abc")')).toBe("ABC");
    expect(value('trim("  x  ")')).toBe("x");
    expect(value('split("a,b", ",")')).toEqual(["a", "b"]);
    expect(value('join(["a", "b"], " ")')).toBe("a b");
    expect(value('first([1, 2])')).toBe(1);
    expect(value("last([1, 2])")).toBe(2);
    expect(value("format(null)")).toBe("");
    expect(value('contains("acorde", "cor")')).toBe(true);
  });

  it("funções numéricas", () => {
    expect(value("add(1, 2, 3)")).toBe(6);
    expect(value("sum([1, 2, 3])")).toBe(6);
    expect(value("subtract(10, 4)")).toBe(6);
    expect(value("multiply(3, 4)")).toBe(12);
    expect(value("divide(10, 4)")).toBe(2.5);
    expect(value("abs(-5)")).toBe(5);
    expect(value("round(3.14159, 2)")).toBe(3.14);
    expect(value("floor(3.9)")).toBe(3);
    expect(value("sqrt(16)")).toBe(4);
    expect(value("min(3, 1, 2)")).toBe(1);
    expect(value("max(3, 1, 2)")).toBe(3);
    expect(value("median(3, 1, 2)")).toBe(2);
  });

  it("funções de data", () => {
    expect(value('formatDate("2026-01-15T00:00:00.000Z", "DD/MM/YYYY")')).toBe("15/01/2026");
    expect(value('dateBetween("2026-01-15", "2026-01-10", "days")')).toBe(5);
    expect(value('dateAdd("2026-01-15", 1, "months")')).toBe("2026-02-15T00:00:00.000Z");
    expect(value('dateAdd("2026-01-15", 7, "days")')).toBe("2026-01-22T00:00:00.000Z");
    expect(errorOf('formatDate("não é data", "DD/MM")')).toContain("data válida");
  });
});

describe("evaluateFormula — erros controlados", () => {
  it("retorna o objeto de erro em vez de lançar", () => {
    expect(errorOf("1 / 0")).toContain("dividir por zero");
    expect(errorOf("foo(1)")).toContain("Função não suportada: foo");
    expect(errorOf('"sem fechamento')).toContain("sem aspas de fechamento");
    expect(errorOf("2 +")).toContain("Esperado um valor");
    expect(errorOf('prop("X")', () => { throw new Error("propriedade ausente"); })).toContain("propriedade");
  });

  it("fórmula vazia resulta em null", () => {
    expect(value("  ")).toBeNull();
  });
});

describe("validateFormula", () => {
  it("aceita expressões válidas com as propriedades existentes", () => {
    expect(validateFormula("2 + 2", [])).toBeNull();
    expect(validateFormula('prop("Valor") * 2', ["valor"])).toBeNull();
  });

  it("rejeita expressões inválidas com a causa", () => {
    expect(validateFormula("", [])).toContain("Informe uma expressão");
    expect(validateFormula("foo(1)", [])).toContain("Função não suportada: foo");
    expect(validateFormula('prop("X")', [])).toContain("X");
    expect(validateFormula("2 +", [])).toBeTruthy();
  });
});

describe("formatFormulaValue", () => {
  it("formata valores para exibição", () => {
    expect(formatFormulaValue(null)).toBe("");
    expect(formatFormulaValue(true)).toBe("Sim");
    expect(formatFormulaValue(false)).toBe("Não");
    expect(formatFormulaValue("texto")).toBe("texto");
    expect(formatFormulaValue([1, 2])).toBe("1, 2");
    expect(formatFormulaValue(1234)).toBe("1.234");
  });
});
