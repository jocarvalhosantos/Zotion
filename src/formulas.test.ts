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

describe("G4 — listas: map, filter e reduce", () => {
  const records = [
    { Nome: "A", Qtd: 3, Prazo: "2026-02-01" },
    { Nome: "B", Qtd: 5, Prazo: null },
    { Nome: "C", Qtd: 7, Prazo: "2026-03-01" },
  ];
  const resolve = (name: string) => (name === "Relação" ? records : null);

  it("map extrai uma propriedade de cada registro da relação", () => {
    expect(value('map(prop("Relação"), "Qtd")', resolve)).toEqual([3, 5, 7]);
    expect(value('map(prop("Relação"), "Nome")', resolve)).toEqual(["A", "B", "C"]);
  });

  it("filter com propriedade, operador e valor mantém os registros que batem", () => {
    expect(value('length(filter(prop("Relação"), "Qtd", ">", 4))', resolve)).toBe(2);
    expect((value('filter(prop("Relação"), "Nome", "is", "B")', resolve) as FormulaValue[]).map((item) => (item as Record<string, FormulaValue>).Nome)).toEqual(["B"]);
    expect(value('length(filter(prop("Relação"), "Prazo", "is not empty", ""))', resolve)).toBe(2);
    expect(value('length(filter(prop("Relação"), "Nome", "contains", "b"))', resolve)).toBe(1);
  });

  it("filter sem propriedade filtra listas de valores", () => {
    expect(value('filter([1, 2, 3, 4], ">=", 2)', resolve)).toEqual([2, 3, 4]);
  });

  it("reduce agrega a lista (com ou sem propriedade)", () => {
    expect(value('reduce(prop("Relação"), "Qtd", "sum")', resolve)).toBe(15);
    expect(value('reduce(prop("Relação"), "Qtd", "average")', resolve)).toBe(5);
    expect(value('reduce(prop("Relação"), "Qtd", "max")', resolve)).toBe(7);
    expect(value('reduce([2, 4, 6], "median")', resolve)).toBe(4);
    expect(value('reduce(prop("Relação"), "Nome", "join")', resolve)).toBe("A, B, C");
    expect(() => value('reduce(prop("Relação"), "Qtd", "whats")', resolve)).toThrow(/não suportada/);
  });

  it("mostra erro claro para alvo inválido no map", () => {
    expect(errorOf('map([1, 2], "nãoExiste")', resolve)).toMatch(/não é uma propriedade/);
  });
});

describe("G4 — regex: match, matchAll, test e replace", () => {
  it("test e match aplicam o padrão", () => {
    expect(value('test("pedido 123", "\\\\d+")')).toBe(true);
    expect(value('test("pedido abc", "\\\\d+")')).toBe(false);
    expect(value('match("pedido 123 e 456", "\\\\d+")')).toBe("123");
    expect(value('match("sem número", "\\\\d+")')).toBeNull();
  });

  it("matchAll devolve todas as ocorrências", () => {
    expect(value('matchAll("a1b22c333", "\\\\d+")')).toEqual(["1", "22", "333"]);
  });

  it("replace usa regex e literalReplace preserva pontos", () => {
    expect(value('replace("a-b-c", "-", "/")')).toBe("a/b/c");
    expect(value('literalReplace("1.2.3", ".", "x")')).toBe("1x2x3");
    expect(value('replace("aa a", "a+", "B")')).toBe("B B");
  });

  it("mostra erro claro para regex inválida", () => {
    expect(errorOf('test("x", "[" )')).toMatch(/Expressão regular inválida/);
  });
});

describe("G4 — paridade de unidades de data (singular/plural)", () => {
  it("aceita unidades no singular e no plural", () => {
    expect(value('dateBetween("2026-01-10", "2026-01-01", "day")')).toBe(9);
    expect(value('dateBetween("2026-01-10", "2026-01-01", "days")')).toBe(9);
    expect(value('dateBetween("2026-01-01", "2025-01-01", "year")')).toBe(1);
    const added = value('dateadd("2026-01-15", 1, "month")') as string;
    expect(added.startsWith("2026-02-15")).toBe(true);
    const subtracted = value('datesubtract("2026-01-31", 1, "day")') as string;
    expect(subtracted.startsWith("2026-01-30")).toBe(true);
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

describe("B3 — lambdas (current/index)", () => {
  const records = [
    { Nome: "A", Qtd: 3, Prazo: "2026-02-01" },
    { Nome: "B", Qtd: 5, Prazo: null },
    { Nome: "C", Qtd: 7, Prazo: "2026-03-01" },
  ];
  const resolve = (name: string) => (name === "Relação" ? records : null);
  const resolveStrict = (name: string) => {
    if (name === "Relação") return records;
    throw new Error(`A propriedade “${name}” não existe nesta base.`);
  };

  it("filter/map/find/findIndex/some/every/count com current", () => {
    expect(value("filter([1, 2, 3, 4], current > 2)")).toEqual([3, 4]);
    expect(value("map([1, 2, 3], current * 2)")).toEqual([2, 4, 6]);
    expect(value("map([1, 2, 3], current + index)")).toEqual([1, 3, 5]);
    expect(value("map([1, 2, 3], index)")).toEqual([0, 1, 2]);
    expect(value("find([\"a\", \"b\", \"c\"], current == \"b\")")).toBe("b");
    expect(value("find([1, 2, 3], current > 10)")).toBeNull();
    expect(value('findIndex(["a", "b"], current == "b")')).toBe(1);
    expect(value("findIndex([1, 2, 3], current > 10)")).toBe(-1);
    expect(value("every([1, 2, 3], current > 0)")).toBe(true);
    expect(value("every([1, -1], current > 0)")).toBe(false);
    expect(value("some([1, -1], current < 0)")).toBe(true);
    expect(value("some([1, 2], current < 0)")).toBe(false);
    expect(value("count([1, 2, 3])")).toBe(3);
    expect(value('count(["Luffy", "Nami", "Sanji"], current.contains("a"))')).toBe(2);
  });

  it("aceita o estilo método (lista.filter(current …)) e o estilo seta", () => {
    expect(value("[1, 2, -3].filter(current > 0).length()")).toBe(2);
    expect(value("[1, 2, 3].map(current * 2).last()")).toBe(6);
    expect(value("[1, 2, 3].map(current => current * 2)")).toEqual([2, 4, 6]);
    expect(value("map([1, 2], current * 10 + index)")).toEqual([10, 21]);
    expect(value("[1, 2, 3].map(current * index)")).toEqual([0, 2, 6]);
  });

  it("lê campos do registro de relação dentro do current", () => {
    expect(value('map(prop("Relação"), current.Qtd * 2)', resolve)).toEqual([6, 10, 14]);
    expect(value('length(filter(prop("Relação"), current.Qtd > 4))', resolve)).toBe(2);
  });

  it("preserva as formas legadas de map (propriedade) e filter (operador, valor)", () => {
    expect(value('map(prop("Relação"), "Qtd")', resolve)).toEqual([3, 5, 7]);
    expect(value('length(filter(prop("Relação"), "Qtd", ">", 4))', resolve)).toBe(2);
    expect(value('filter([1, 2, 3, 4], ">=", 2)')).toEqual([2, 3, 4]);
  });

  it("current/index fora de lambda e lambda em função errada dão erro claro", () => {
    expect(errorOf("current > 1", resolveStrict)).toContain("Variável não definida: current");
    expect(errorOf("length(current)", resolveStrict)).toContain("Variável não definida");
    expect(errorOf("map([1, 2], current * 2) + current", resolveStrict)).toContain("Variável não definida");
  });
});

describe("B3 — getters de data e membros", () => {
  it("getters de data sem parênteses (paridade Notion: day/weekday 1=seg a 7=dom)", () => {
    expect(value('"2026-01-15T00:00:00.000Z".year')).toBe(2026);
    expect(value('"2026-01-15T00:00:00.000Z".month')).toBe(1);
    // 2026-01-15 é uma quinta-feira → 4 (seg=1 … dom=7)
    expect(value('"2026-01-15T00:00:00.000Z".day')).toBe(4);
    expect(value('"2026-01-15T00:00:00.000Z".weekday')).toBe(4);
    // 2026-01-04 é domingo → 7
    expect(value('"2026-01-04T00:00:00.000Z".day')).toBe(7);
    expect(value('"2026-01-15T00:00:00.000Z".date')).toBe(15);
    expect(value('"2026-01-15T17:35:42.123Z".hour')).toBe(17);
    expect(value('"2026-01-15T17:35:42.123Z".minute')).toBe(35);
    expect(value('"2026-01-15T17:35:42.123Z".second')).toBe(42);
    expect(value('"2026-01-15T17:35:42.123Z".millisecond')).toBe(123);
    expect(value('"2026-01-15T00:00:00.000Z".week')).toBe(3);
    // domingo 2025-12-28 pertence à última semana ISO de 2025 (W52)
    expect(value('"2025-12-28T00:00:00.000Z".week')).toBe(52);
  });

  it("length de texto/lista e membros de link", () => {
    expect(value('"abc".length')).toBe(3);
    expect(value("[1, 2, 3].length")).toBe(3);
    expect(value('link("Site", "https://ex.com").url')).toBe("https://ex.com");
    expect(value('link("Site", "https://ex.com").label')).toBe("Site");
  });

  it("campo de registro via ponto e erros claros", () => {
    const resolve = (name: string) => (name === "Relação"
      ? [{ Nome: "A", Qtd: 3 }, { Nome: "B", Qtd: 5 }]
      : null);
    expect(value('prop("Relação").first().Nome', resolve)).toBe("A");
    expect(errorOf('"não é data".year')).toContain("Membro");
    expect(errorOf('"texto".url')).toContain("Membro");
    expect(errorOf("1.year")).toContain("Membro");
  });
});

describe("B3 — let/lets e variáveis", () => {
  const resolveStrict = () => { throw new Error("A propriedade não existe nesta base."); };

  it("let nomeia um valor e usa no cálculo (paridade Notion)", () => {
    expect(value("let(radius, 4, round(pi() * radius ^ 2))")).toBe(50);
    expect(value("let(a, 2, a + 2)")).toBe(4);
    expect(value("lets(base, 3, height, 8, base * height / 2)")).toBe(12);
    expect(value("lets(a, 1, b, a + 1, b * 2)")).toBe(4);
    // variável criada à esquerda vale à direita (mesmo escopo da fórmula)
    expect(value("let(a, 5, a) + let(b, 1, b)")).toBe(6);
    expect(errorOf("(let(a, 2)) + a")).toContain("(nome, valor, expressão)");
  });

  it("exige pares (nome, valor) e identificador como nome", () => {
    expect(errorOf("let(1, 2, 3)", resolveStrict)).toContain("identificador");
    expect(errorOf("let(a, 2)", resolveStrict)).toContain("(nome, valor, expressão)");
  });

  it("variável desconhecida dá erro claro; atalho de propriedade funciona", () => {
    expect(errorOf("fooBar * 2", resolveStrict)).toContain("Variável não definida: fooBar");
    const resolveProp = (name: string) => (name === "Valor" ? 5 : (() => { throw new Error(`A propriedade “${name}” não existe nesta base.`); })());
    expect(value("Valor * 2", resolveProp)).toBe(10);
  });
});

describe("B3 — toNumber, sign, repeat e link", () => {
  it("toNumber converte texto, número e booleano", () => {
    expect(value('toNumber("42")')).toBe(42);
    expect(value('toNumber("3,14")')).toBeCloseTo(3.14);
    expect(value("toNumber(7)")).toBe(7);
    expect(value("toNumber(true)")).toBe(1);
    expect(value("toNumber(false)")).toBe(0);
    expect(value('toNumber("abc")')).toBeNull();
    expect(value("toNumber(null)")).toBeNull();
  });

  it("sign devolve -1, 0 ou 1", () => {
    expect(value("sign(5)")).toBe(1);
    expect(value("sign(-5)")).toBe(-1);
    expect(value("sign(0)")).toBe(0);
  });

  it("repeat repete o texto N vezes", () => {
    expect(value('repeat("ab", 3)')).toBe("ababab");
    expect(value('repeat("x", 0)')).toBe("");
    expect(errorOf('repeat("x", 1.5)')).toContain("inteiro");
    expect(errorOf('repeat("x", -1)')).toContain("inteiro");
  });

  it("link cria um vínculo com rótulo (paridade Notion: rótulo primeiro)", () => {
    const result = value('link("Chamar", "tel:+5511999999999")') as { __link: true; url: string; label: string };
    expect(result).toEqual({ __link: true, url: "tel:+5511999999999", label: "Chamar" });
    expect(formatFormulaValue(result)).toBe("Chamar");
    const bare = value('link("https://ex.com")') as { __link: true; url: string; label: string };
    expect(bare.url).toBe("https://ex.com");
    expect(formatFormulaValue(bare)).toBe("https://ex.com");
    expect(errorOf('link("não é url")')).toContain("URL com esquema");
  });

  it("validateFormula aceita as novas construções", () => {
    expect(validateFormula("map([1, 2], current * 2)", [])).toBeNull();
    expect(validateFormula("[1, 2, 3].filter(current > 1)", [])).toBeNull();
    expect(validateFormula('"2026-01-15".year', [])).toBeNull();
    expect(validateFormula("let(a, 1, a * 2)", [])).toBeNull();
    expect(validateFormula('link("Site", "https://ex.com")', [])).toBeNull();
    expect(validateFormula("current > 1", [])).toContain("Variável não definida");
    expect(validateFormula('"abc".membroFalso', [])).toContain("Membro não suportado");
  });
});

describe("B3 — funções de lista: unique, sort, reverse, slice, flat", () => {
  it("unique remove duplicados mantendo a primeira ocorrência", () => {
    expect(value("unique([1, 2, 1, 3, 2])")).toEqual([1, 2, 3]);
    expect(value('unique(["a", "b", "a"])')).toEqual(["a", "b"]);
    expect(value("unique([1, [1, 2], [1, 2]])")).toEqual([1, [1, 2]]);
    expect(value("unique([])")).toEqual([]);
    expect(errorOf("unique(1)")).toContain("lista");
  });

  it("sort ordena asc/desc valores, textos e datas (paridade dos comparadores)", () => {
    expect(value("sort([3, 1, 2])")).toEqual([1, 2, 3]);
    expect(value('sort([3, 1, 2], "desc")')).toEqual([3, 2, 1]);
    expect(value('sort(["b", "c", "a"])')).toEqual(["a", "b", "c"]);
    expect(value('sort(["b", "c", "a"], "desc")')).toEqual(["c", "b", "a"]);
    expect(value('sort(["2026-03-01", "2026-01-15", "2026-02-01"])')).toEqual(["2026-01-15", "2026-02-01", "2026-03-01"]);
    expect(errorOf('sort([1, 2, 3], "Qtd", "lateral")')).toContain("ordem");
  });

  it("sort ordena registros de relação por campo", () => {
    const records = [
      { Nome: "C", Qtd: 7 },
      { Nome: "A", Qtd: 3 },
      { Nome: "B", Qtd: 5 },
    ];
    const resolve = (name: string) => (name === "Relação" ? records : null);
    expect(value('map(sort(prop("Relação"), "Qtd"), "Nome")', resolve)).toEqual(["A", "B", "C"]);
    expect(value('map(sort(prop("Relação"), "Qtd", "desc"), "Nome")', resolve)).toEqual(["C", "B", "A"]);
    expect(errorOf('sort([1, 2], "Qtd")', resolve)).toContain("registros");
  });

  it("reverse inverte uma cópia da lista", () => {
    expect(value("reverse([1, 2, 3])")).toEqual([3, 2, 1]);
    expect(value("reverse([])")).toEqual([]);
    expect(errorOf("reverse(5)")).toContain("lista");
  });

  it("slice extrai um trecho (com início/fim e índices negativos)", () => {
    expect(value("slice([1, 2, 3, 4], 1, 3)")).toEqual([2, 3]);
    expect(value("slice([1, 2, 3, 4], 1)")).toEqual([2, 3, 4]);
    expect(value("slice([1, 2, 3, 4], -2)")).toEqual([3, 4]);
    expect(errorOf('slice([1, 2], "x")')).toContain("número");
  });

  it("flat aplaina um nível", () => {
    expect(value("flat([[1, 2], [3], 4, [5, [6]]])")).toEqual([1, 2, 3, 4, 5, [6]]);
    expect(value("flat([1, 2])")).toEqual([1, 2]);
    expect(errorOf("flat(7)")).toContain("lista");
  });

  it("aceita a forma método e o validador as aprova", () => {
    expect(value("[3, 1, 2].sort()")).toEqual([1, 2, 3]);
    expect(value("[1, 2, 1].unique().last()")).toBe(2);
    expect(value("[1, 2, 3, 4].slice(1).reverse()")).toEqual([4, 3, 2]);
    expect(validateFormula("unique([1, 2])", [])).toBeNull();
    expect(validateFormula('sort([1, 2], "desc")', [])).toBeNull();
    expect(validateFormula("reverse([1])", [])).toBeNull();
    expect(validateFormula("slice([1, 2], 0, 1)", [])).toBeNull();
    expect(validateFormula("flat([[1]])", [])).toBeNull();
  });
});

describe("B3 — validador em paridade com o runtime (current.Nome sobre Relação)", () => {
  const propertyNames = ["Relação"];
  const records = [
    { Nome: "A", Qtd: 3, Prazo: "2026-02-01" },
    { Nome: "B", Qtd: 5, Prazo: null },
  ];
  const resolve = (name: string) => (name === "Relação" ? records : null);

  it("aceita current.<qualquer campo> dentro de lambda sobre Relação", () => {
    expect(validateFormula('map(prop("Relação"), current.Nome)', propertyNames)).toBeNull();
    expect(validateFormula('filter(prop("Relação"), current.Prazo == "2026-02-01")', propertyNames)).toBeNull();
    expect(validateFormula('map(prop("Relação"), current.Qtd * 2)', propertyNames)).toBeNull();
    // o runtime executa o mesmo que o validador aprovou
    expect(value('map(prop("Relação"), current.Nome)', resolve)).toEqual(["A", "B"]);
    expect(value('map(prop("Relação"), current.Nome + " " + current.Nome)', resolve)).toEqual(["A A", "B B"]);
  });

  it("aceita campos após find/first/last/at e após let", () => {
    expect(validateFormula('find(prop("Relação"), current.Qtd > 4).Nome', propertyNames)).toBeNull();
    expect(validateFormula('prop("Relação").first().Nome', propertyNames)).toBeNull();
    expect(validateFormula("let(row, find(prop(\"Relação\"), current.Qtd > 4), row.Nome)", propertyNames)).toBeNull();
  });

  it("continua rejeitando membro inválido em lista e em texto", () => {
    // Relação resolve para lista: o runtime também não aceita campo direto nela.
    expect(validateFormula('prop("Relação").Nome', propertyNames)).toContain("Membro não suportado");
    expect(validateFormula('"abc".membroFalso', [])).toContain("Membro não suportado");
  });
});
