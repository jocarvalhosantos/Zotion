export interface FormulaRecord extends Record<string, FormulaValue> {}
export interface FormulaLink { readonly __link: true; url: string; label: string; }
export type FormulaValue = string | number | boolean | null | FormulaValue[] | FormulaRecord | FormulaLink;
export type FormulaEvaluation = { value: FormulaValue } | { error: string };

type Token = { kind: "number" | "string" | "identifier" | "symbol" | "eof"; value: string };
type Expression =
  | { kind: "literal"; value: FormulaValue }
  | { kind: "array"; values: Expression[] }
  | { kind: "property"; name: string }
  | { kind: "unary"; operator: string; value: Expression }
  | { kind: "binary"; operator: string; left: Expression; right: Expression }
  | { kind: "conditional"; condition: Expression; yes: Expression; no: Expression }
  | { kind: "call"; name: string; arguments: Expression[] }
  | { kind: "method"; target: Expression; name: string; arguments: Expression[] }
  | { kind: "lambda"; parameters: string[]; body: Expression }
  | { kind: "variable"; name: string }
  | { kind: "member"; target: Expression; name: string };

/** B3: callback (current/index) como valor não avaliado, consumido por map/filter/find/etc. */
interface FormulaLambda { readonly __lambda: true; parameters: string[]; body: Expression; }
type Evaluable = FormulaValue | FormulaLambda;

const MAX_FORMULA_LENGTH = 2_000;
const MAX_TOKENS = 512;
const MAX_DEPTH = 64;

function tokenize(source: string): Token[] {
  if (source.length > MAX_FORMULA_LENGTH) throw new Error(`A fórmula ultrapassa ${MAX_FORMULA_LENGTH} caracteres.`);
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) { index += 1; continue; }
    // O ponto decimal só entra no número quando seguido de dígito — "1.year" é 1 + membro.
    const number = source.slice(index).match(/^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if (number) {
      tokens.push({ kind: "number", value: number[0] });
      index += number[0].length;
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      index += 1;
      let value = "";
      let closed = false;
      while (index < source.length) {
        const next = source[index++];
        if (next === quote) { closed = true; break; }
        if (next === "\\") {
          const escaped = source[index++];
          const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', "'": "'" };
          value += escapes[escaped] ?? escaped;
        } else value += next;
      }
      if (!closed) throw new Error("Há uma string sem aspas de fechamento.");
      tokens.push({ kind: "string", value });
      continue;
    }
    const identifier = source.slice(index).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (identifier) {
      tokens.push({ kind: "identifier", value: identifier[0] });
      index += identifier[0].length;
      continue;
    }
    const operator = ["=>", "===", "!==", ">=", "<=", "==", "!=", "&&", "||"].find((candidate) => source.startsWith(candidate, index));
    if (operator) {
      tokens.push({ kind: "symbol", value: operator });
      index += operator.length;
      continue;
    }
    if ("+-*/%^><!?:(),[].".includes(char)) {
      tokens.push({ kind: "symbol", value: char });
      index += 1;
      continue;
    }
    throw new Error(`Caractere não suportado: ${char}`);
  }
  if (tokens.length > MAX_TOKENS) throw new Error(`A fórmula ultrapassa o limite de ${MAX_TOKENS} partes.`);
  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

class Parser {
  private index = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) { this.tokens = tokens; }

  parse(): Expression {
    const expression = this.parseConditional(0);
    if (this.peek().kind !== "eof") throw new Error(`Parte inesperada: ${this.peek().value}`);
    return expression;
  }

  private peek(): Token { return this.tokens[this.index]; }
  private take(): Token { return this.tokens[this.index++]; }
  private match(value: string): boolean {
    if (this.peek().value !== value) return false;
    this.index += 1;
    return true;
  }
  private expect(value: string): void {
    if (!this.match(value)) throw new Error(`Esperado “${value}”, recebido “${this.peek().value || "fim da fórmula"}”.`);
  }

  private parseConditional(depth: number): Expression {
    if (depth > MAX_DEPTH) throw new Error("A fórmula está aninhada profundamente demais.");
    const condition = this.parseBinary(1, depth + 1);
    if (!this.match("?")) return condition;
    const yes = this.parseConditional(depth + 1);
    this.expect(":");
    const no = this.parseConditional(depth + 1);
    return { kind: "conditional", condition, yes, no };
  }

  private parseBinary(minPrecedence: number, depth: number): Expression {
    let left = this.parseUnary(depth + 1);
    while (true) {
      const token = this.peek();
      const operator = token.kind === "symbol" ? token.value : token.kind === "identifier" ? token.value.toLocaleLowerCase("en-US") : null;
      if (operator === null) break;
      const precedence = this.precedence(operator);
      if (precedence < minPrecedence) break;
      this.take();
      const right = this.parseBinary(precedence + (operator === "^" ? 0 : 1), depth + 1);
      left = { kind: "binary", operator, left, right };
    }
    return left;
  }

  private precedence(operator: string): number {
    if (operator === "or" || operator === "||") return 2;
    if (operator === "and" || operator === "&&") return 3;
    if (["==", "===", "!=", "!==", ">", ">=", "<", "<="].includes(operator)) return 4;
    if (operator === "+" || operator === "-") return 5;
    if (["*", "/", "%"].includes(operator)) return 6;
    if (operator === "^") return 7;
    return 0;
  }

  private parseUnary(depth: number): Expression {
    const token = this.peek();
    const operator = token.kind === "symbol" ? token.value : token.kind === "identifier" ? token.value.toLocaleLowerCase("en-US") : null;
    if (operator !== null && ["!", "+", "-", "not"].includes(operator)) {
      this.take();
      return { kind: "unary", operator, value: this.parseUnary(depth + 1) };
    }
    return this.parsePostfix(depth + 1);
  }

  private parsePostfix(depth: number): Expression {
    let expression = this.parsePrimary(depth + 1);
    while (this.peek().value === ".") {
      this.take();
      const name = this.take();
      if (name.kind !== "identifier") throw new Error("Esperado o nome de uma função ou membro após o ponto.");
      if (this.peek().value === "(") {
        this.expect("(");
        expression = { kind: "method", target: expression, name: name.value, arguments: this.parseArguments(depth + 1) };
      } else {
        // B3: getter sem parênteses (getters de data: "2026-01-15".year, "abc".length, link.url).
        expression = { kind: "member", target: expression, name: name.value };
      }
    }
    return expression;
  }

  private parsePrimary(depth: number): Expression {
    if (depth > MAX_DEPTH) throw new Error("A fórmula está aninhada profundamente demais.");
    const token = this.take();
    if (token.kind === "number") return { kind: "literal", value: Number(token.value) };
    if (token.kind === "string") return { kind: "literal", value: token.value };
    if (token.value === "(") {
      const expression = this.parseConditional(depth + 1);
      this.expect(")");
      return expression;
    }
    if (token.value === "[") {
      const values: Expression[] = [];
      if (!this.match("]")) {
        do { values.push(this.parseConditional(depth + 1)); } while (this.match(","));
        this.expect("]");
      }
      return { kind: "array", values };
    }
    if (token.kind === "identifier") {
      const identifier = token.value.toLocaleLowerCase("en-US");
      if (identifier === "true") return { kind: "literal", value: true };
      if (identifier === "false") return { kind: "literal", value: false };
      if (identifier === "null") return { kind: "literal", value: null };
      if (this.match("(")) return { kind: "call", name: token.value, arguments: this.parseArguments(depth + 1) };
      // B3: identificador solto é uma variável (let/lets, current, index ou atalho de propriedade).
      return { kind: "variable", name: token.value };
    }
    throw new Error(`Esperado um valor, recebido “${token.value || "fim da fórmula"}”.`);
  }

  /** B3: argumento que pode ser um lambda explícito ("current => …" / "current, index => …"). */
  private parseArgument(depth: number): Expression {
    const token = this.peek();
    if (token.kind === "identifier" && (token.value === "current" || token.value === "index")) {
      const parameters = token.value === "current" && this.tokens[this.index + 1]?.value === "index" && this.tokens[this.index + 2]?.value === "=>"
        ? ["current", "index"]
        : [token.value];
      if (this.tokens[this.index + parameters.length]?.value === "=>") {
        for (let step = 0; step < parameters.length; step += 1) this.take();
        this.take(); // "=>"
        return { kind: "lambda", parameters, body: this.parseConditional(depth + 1) };
      }
    }
    // Sem "=>", o corpo da lambda é escrito direto ("filter(x, current > 1)"):
    // o avaliador embrulha a expressão em um lambda implícito quando a função aceita callback.
    return this.parseConditional(depth + 1);
  }

  private parseArguments(depth: number): Expression[] {
    const arguments_: Expression[] = [];
    if (!this.match(")")) {
      do { arguments_.push(this.parseArgument(depth + 1)); } while (this.match(","));
      this.expect(")");
    }
    return arguments_;
  }
}

function isLambda(value: unknown): value is FormulaLambda {
  return value !== null && typeof value === "object" && (value as FormulaLambda).__lambda === true;
}

function plainValue(value: Evaluable, label = "valor"): FormulaValue {
  if (isLambda(value)) throw new Error(`${label} não pode ser uma lambda (current).`);
  return value;
}

function isLink(value: FormulaValue): value is FormulaLink {
  return value !== null && typeof value === "object" && !Array.isArray(value) && (value as FormulaLink).__link === true;
}

function asNumber(value: Evaluable, label = "valor"): number {
  if (isLambda(value)) throw new Error(`${label} não pode ser uma lambda (current).`);
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} precisa ser um número.`);
  return value;
}

function asString(value: Evaluable, label = "valor"): string {
  if (isLambda(value)) throw new Error(`${label} não pode ser uma lambda (current).`);
  if (typeof value !== "string") throw new Error(`${label} precisa ser um texto.`);
  return value;
}

function asBoolean(value: Evaluable, label = "condição"): boolean {
  if (isLambda(value)) throw new Error(`${label} não pode ser uma lambda (current).`);
  if (typeof value !== "boolean") throw new Error(`${label} precisa ser verdadeiro ou falso.`);
  return value;
}

function isEmpty(value: Evaluable): boolean {
  return value === null || value === "" || value === 0 || (Array.isArray(value) && value.length === 0);
}

function isRecord(value: FormulaValue): value is Record<string, FormulaValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !isLambda(value);
}

function asList(value: Evaluable, name: string): FormulaValue[] {
  if (!Array.isArray(value)) throw new Error(`${name} precisa de uma lista (relação ou array).`);
  return value;
}

/** Busca uma propriedade num registro de linha, sem diferenciar maiúsculas/acentos. */
function recordField(record: Record<string, FormulaValue>, name: string): FormulaValue {
  const normalized = name.toLocaleLowerCase("pt-BR");
  for (const [key, fieldValue] of Object.entries(record)) if (key.toLocaleLowerCase("pt-BR") === normalized) return fieldValue;
  return null;
}

function deepEqual(left: FormulaValue, right: FormulaValue): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Mesma semântica dos operadores de comparação da linguagem (numérica com fallback textual). */
function compareValues(left: FormulaValue, right: FormulaValue): number {
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "string" && typeof right === "string") {
    const asDates = [new Date(left), new Date(right)];
    if (left && right && !Number.isNaN(asDates[0].getTime()) && !Number.isNaN(asDates[1].getTime()) && /^\d{4}-\d{2}-\d{2}/.test(left) && /^\d{4}-\d{2}-\d{2}/.test(right)) {
      return asDates[0].getTime() - asDates[1].getTime();
    }
    return left.localeCompare(right, "en", { numeric: true });
  }
  return String(left ?? "").localeCompare(String(right ?? ""), "en", { numeric: true });
}

const FILTER_NEGATED = new Set(["is not", "não é", "!="]);
const FILTER_CONTAINS = new Set(["contains", "contém"]);
const FILTER_NOT_CONTAINS = new Set(["does not contain", "não contém"]);
const FILTER_EMPTY = new Set(["is empty", "está vazio"]);
const FILTER_NOT_EMPTY = new Set(["is not empty", "não está vazio"]);

function valueMatches(item: FormulaValue, operator: string, expected: FormulaValue): boolean {
  const op = operator.toLocaleLowerCase("pt-BR").trim();
  if (op === "is" || op === "é" || op === "==") return deepEqual(item, expected);
  if (FILTER_NEGATED.has(op)) return !deepEqual(item, expected);
  if (FILTER_CONTAINS.has(op)) return typeof item === "string" ? item.toLocaleLowerCase("pt-BR").includes(String(expected ?? "").toLocaleLowerCase("pt-BR")) : Array.isArray(item) ? item.some((entry) => deepEqual(entry, expected)) : false;
  if (FILTER_NOT_CONTAINS.has(op)) return !valueMatches(item, "contains", expected);
  if (FILTER_EMPTY.has(op)) return isEmpty(item);
  if (FILTER_NOT_EMPTY.has(op)) return !isEmpty(item);
  const comparison = compareValues(item, expected);
  if (op === ">" || op === "greater than" || op === "maior que") return comparison > 0;
  if (op === ">=" || op === "greater or equal" || op === "maior ou igual") return comparison >= 0;
  if (op === "<" || op === "less than" || op === "menor que") return comparison < 0;
  if (op === "<=" || op === "less or equal" || op === "menor ou igual") return comparison <= 0;
  throw new Error(`Operador de filtro não suportado: ${operator}`);
}

/** Aplica `target` a um item: propriedade do registro (linha de relação) ou função de 1 argumento. */
function mapItem(item: FormulaValue, target: string, ctx: EvalContext): FormulaValue {
  if (isRecord(item)) return recordField(item, target);
  if (item === null) return null;
  try {
    return evaluateCall(target, [item], ctx);
  } catch {
    throw new Error(`map: “${target}” não é uma propriedade do registro nem uma função suportada.`);
  }
}

const REDUCE_FUNCTIONS = ["sum", "add", "average", "mean", "median", "min", "max", "count", "count unique", "first", "last", "join"];

function reduceList(list: FormulaValue[], name: string): FormulaValue {
  const key = name.toLocaleLowerCase("pt-BR").trim();
  if (!REDUCE_FUNCTIONS.includes(key)) throw new Error(`reduce: função não suportada (${name}). Use sum, average, median, min, max, count, count unique, first, last ou join.`);
  if (key === "count") return list.length;
  if (key === "count unique") return [...new Set(list.map((item) => JSON.stringify(item)))].length;
  if (key === "first") return list[0] ?? null;
  if (key === "last") return list.at(-1) ?? null;
  if (key === "join") return list.map((item) => item === null ? "" : String(item)).join(", ");
  const numbers = list.filter((item): item is number => typeof item === "number");
  if (key === "sum" || key === "add") return numbers.reduce((total, item) => total + item, 0);
  if (key === "average" || key === "mean") return numbers.length ? numbers.reduce((total, item) => total + item, 0) / numbers.length : null;
  if (key === "median") {
    const sorted = [...numbers].sort((a, b) => a - b);
    if (sorted.length === 0) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }
  if (key === "min") return numbers.length ? Math.min(...numbers) : null;
  return numbers.length ? Math.max(...numbers) : null;
}

function safeRegExp(pattern: string, flags = ""): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch (error) {
    throw new Error(`Expressão regular inválida: ${error instanceof Error ? error.message : "padrão não aceito"}`);
  }
}

function flatten(values: FormulaValue[]): FormulaValue[] {
  return values.flatMap((value) => Array.isArray(value) ? flatten(value) : [value]);
}

function numericArguments(values: Evaluable[]): number[] {
  return flatten(values.map((value) => plainValue(value))).filter((value) => value !== null).map((value) => asNumber(value));
}

// ---------- B3: lambdas (current/index), getters de data, let/lets ----------

/** Funções que aceitam callback (current/index) no argumento de lista. */
const LAMBDA_FUNCTIONS = new Set(["map", "filter", "find", "findindex", "some", "every", "count"]);

/** Funções que devolvem um registro único — o ponto abre qualquer campo da linha. */
const ROW_FUNCTIONS = new Set(["find", "first", "last", "at"]);

/** Membros válidos após o ponto (getters de data, length, url/label de link, campos de registro). */
const DATE_MEMBER_NAMES = new Set(["year", "month", "day", "date", "weekday", "hour", "minute", "second", "millisecond", "week"]);
const MEMBER_NAMES = new Set([...DATE_MEMBER_NAMES, "length", "url", "label", "name", "email"]);

/** Semana ISO (1-53), como week() do Notion. */
function isoWeek(date: Date): number {
  const adjusted = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = adjusted.getUTCDay() || 7;
  adjusted.setUTCDate(adjusted.getUTCDate() + 4 - dayNumber);
  const yearStart = Date.UTC(adjusted.getUTCFullYear(), 0, 1);
  return Math.ceil(((adjusted.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

function isIsoDateText(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(new Date(value).getTime());
}

/** B3: getters de data sem parênteses ("2026-01-15".year), length de texto/lista e url/label de link. */
function evaluateMember(target: FormulaValue, name: string): FormulaValue {
  const member = name.toLocaleLowerCase("en-US");
  if (member === "length") {
    if (typeof target === "string" || Array.isArray(target)) return target.length;
    throw new Error("length só vale para texto ou lista.");
  }
  if (isLambda(target)) throw new Error("Não é possível acessar um membro de uma lambda (current).");
  if (isLink(target)) {
    if (member === "url") return target.url;
    if (member === "label") return target.label;
    throw new Error(`Membro não suportado em link: ${name}`);
  }
  if (isIsoDateText(target)) {
    const date = new Date(target);
    if (member === "year") return date.getUTCFullYear();
    if (member === "month") return date.getUTCMonth() + 1;
    // Paridade Notion: day/weekday devolve 1 (segunda) a 7 (domingo); date é o dia do mês.
    if (member === "day" || member === "weekday") return date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    if (member === "date") return date.getUTCDate();
    if (member === "hour") return date.getUTCHours();
    if (member === "minute") return date.getUTCMinutes();
    if (member === "second") return date.getUTCSeconds();
    if (member === "millisecond") return date.getUTCMilliseconds();
    if (member === "week") return isoWeek(date);
    throw new Error(`Membro não suportado em data: ${name}`);
  }
  if (isRecord(target)) return recordField(target, member) ?? null;
  if (typeof target === "string") {
    if (DATE_MEMBER_NAMES.has(member)) throw new Error(`Membro “${name}” só vale para datas (ex.: "2026-01-15".year).`);
    throw new Error(`Membro não suportado: ${name}`);
  }
  throw new Error(`Membro não suportado: ${name}`);
}

/** A expressão (ou uma parte dela) referencia uma variável? Usa-se para decidir lambda implícita. */
function usesVariable(expression: Expression): boolean {
  switch (expression.kind) {
    case "variable":
    case "lambda":
      return true;
    case "array":
      return expression.values.some(usesVariable);
    case "unary":
      return usesVariable(expression.value);
    case "binary":
      return usesVariable(expression.left) || usesVariable(expression.right);
    case "conditional":
      return usesVariable(expression.condition) || usesVariable(expression.yes) || usesVariable(expression.no);
    case "call":
      return expression.arguments.some(usesVariable);
    case "method":
      return usesVariable(expression.target) || expression.arguments.some(usesVariable);
    case "member":
      return usesVariable(expression.target);
    default:
      return false;
  }
}

/** Nomes de variáveis criados por let/lets (escopo interno de lambda não conta). */
function collectLetNames(expression: Expression, out: Set<string>): void {
  if (expression.kind === "lambda") return;
  if (expression.kind === "call") {
    const name = expression.name.toLocaleLowerCase("en-US");
    if ((name === "let" || name === "lets") && expression.arguments.length >= 3 && expression.arguments.length % 2 === 1) {
      for (let index = 0; index + 2 < expression.arguments.length; index += 2) {
        const nameExpression = expression.arguments[index];
        if (nameExpression.kind === "variable") out.add(nameExpression.name);
      }
    }
    for (const argument of expression.arguments) collectLetNames(argument, out);
    return;
  }
  if (expression.kind === "binary") {
    collectLetNames(expression.left, out);
    collectLetNames(expression.right, out);
    return;
  }
  if (expression.kind === "conditional") {
    collectLetNames(expression.condition, out);
    collectLetNames(expression.yes, out);
    collectLetNames(expression.no, out);
    return;
  }
  if (expression.kind === "array") {
    for (const item of expression.values) collectLetNames(item, out);
    return;
  }
  if (expression.kind === "unary") {
    collectLetNames(expression.value, out);
    return;
  }
  if (expression.kind === "method") {
    collectLetNames(expression.target, out);
    for (const argument of expression.arguments) collectLetNames(argument, out);
  }
}

/** Paridade: aceita unidades no singular ou no plural ("day" e "days"). */
function normalizeDateUnit(unitValue: Evaluable, label = "unidade"): string {
  const unit = asString(unitValue, label).toLocaleLowerCase("en-US").trim();
  return unit.length > 3 && unit.endsWith("s") ? unit.slice(0, -1) : unit;
}

function dateBetween(first: Evaluable, second: Evaluable, unitValue: Evaluable): number {
  const firstDate = new Date(asString(first, "data"));
  const secondDate = new Date(asString(second, "data"));
  if (Number.isNaN(firstDate.getTime()) || Number.isNaN(secondDate.getTime())) throw new Error("dateBetween precisa de duas datas válidas.");
  const unit = normalizeDateUnit(unitValue);
  const milliseconds = firstDate.getTime() - secondDate.getTime();
  const days = milliseconds / 86_400_000;
  if (unit === "minute") return Math.trunc(milliseconds / 60_000);
  if (unit === "hour") return Math.trunc(milliseconds / 3_600_000);
  if (unit === "day") return Math.trunc(days);
  if (unit === "week") return Math.trunc(days / 7);
  const months = (firstDate.getUTCFullYear() - secondDate.getUTCFullYear()) * 12 + firstDate.getUTCMonth() - secondDate.getUTCMonth();
  if (unit === "month") return months;
  if (unit === "quarter") return Math.trunc(months / 3);
  if (unit === "year") return Math.trunc(months / 12);
  throw new Error("Unidade de data não suportada.");
}

interface EvalContext { depth: number; resolveProperty: (name: string) => FormulaValue; scope: Map<string, FormulaValue>; }

/** B3: executa o corpo da lambda com current (item) e index (posição) no escopo. */
function applyLambda(lambda: FormulaLambda, item: FormulaValue, index: number, ctx: EvalContext): FormulaValue {
  const lambdaScope = new Map(ctx.scope);
  lambda.parameters.forEach((parameterName, position) => { lambdaScope.set(parameterName, position === 0 ? item : index); });
  return evaluateExpression(lambda.body, ctx.resolveProperty, ctx.depth, lambdaScope);
}

function evaluateCall(name: string, values: Evaluable[], ctx: EvalContext): FormulaValue {
  const key = name.toLocaleLowerCase("en-US");
  if (values.some(isLambda) && !LAMBDA_FUNCTIONS.has(key)) {
    throw new Error(`Lambdas (current) só podem ser usadas em: ${[...LAMBDA_FUNCTIONS].join(", ")}.`);
  }
  if (key === "and" || key === "or") {
    if (values.length < 2) throw new Error(`${name} precisa de pelo menos duas condições.`);
    const conditions = values.map((value) => asBoolean(value));
    return key === "and" ? conditions.every(Boolean) : conditions.some(Boolean);
  }
  if (key === "not") {
    if (values.length !== 1) throw new Error("not precisa de uma condição.");
    return !asBoolean(values[0]);
  }
  if (key === "if") {
    if (values.length !== 3) throw new Error("if precisa de três argumentos.");
    return asBoolean(values[0]) ? plainValue(values[1]) : plainValue(values[2]);
  }
  if (key === "ifs") {
    if (values.length < 3) throw new Error("ifs precisa de uma condição, um valor e um resultado padrão.");
    for (let index = 0; index + 1 < values.length - 1; index += 2) if (asBoolean(values[index])) return plainValue(values[index + 1]);
    return plainValue(values.at(-1) ?? null);
  }
  if (key === "empty") return values.length === 1 && isEmpty(values[0]);
  if (key === "length") {
    if (values.length !== 1) throw new Error("length precisa de um argumento.");
    if (typeof values[0] === "string" || Array.isArray(values[0])) return values[0].length;
    throw new Error("length precisa de texto ou lista.");
  }
  if (key === "format") {
    if (values.length !== 1) throw new Error("format precisa de um argumento.");
    const value = values[0];
    return value === null ? "" : Array.isArray(value) ? value.map((item) => item === null ? "" : String(item)).join(", ") : String(value);
  }
  if (key === "contains" || key === "includes") {
    if (values.length !== 2) throw new Error(`${name} precisa de dois argumentos.`);
    const [source, search] = values;
    return typeof source === "string" ? source.includes(String(search ?? "")) : Array.isArray(source) ? source.some((item) => item === search) : false;
  }
  if (key === "substring") {
    if (values.length < 2 || values.length > 3) throw new Error("substring precisa de dois ou três argumentos.");
    const text = asString(values[0]);
    return text.slice(asNumber(values[1]), values[2] === undefined ? undefined : asNumber(values[2]));
  }
  if (key === "replace") {
    if (values.length !== 3) throw new Error("replace precisa de três argumentos.");
    return asString(values[0]).replace(safeRegExp(asString(values[1]), "g"), asString(values[2]));
  }
  if (key === "literalreplace" || key === "replacetext") {
    if (values.length !== 3) throw new Error("literalReplace precisa de três argumentos.");
    return asString(values[0]).split(asString(values[1])).join(asString(values[2]));
  }
  if (key === "match") {
    if (values.length !== 2) throw new Error("match precisa de um texto e um padrão.");
    const match = asString(values[0]).match(safeRegExp(asString(values[1])));
    return match ? (match[0] ?? null) : null;
  }
  if (key === "matchall") {
    if (values.length !== 2) throw new Error("matchAll precisa de um texto e um padrão.");
    return [...asString(values[0]).matchAll(safeRegExp(asString(values[1]), "g"))].map((match) => match[0]);
  }
  if (key === "test") {
    if (values.length !== 2) throw new Error("test precisa de um texto e um padrão.");
    return asString(values[0]).match(safeRegExp(asString(values[1]))) !== null;
  }
  if (key === "map") {
    if (values.length !== 2) throw new Error("map precisa de uma lista e de uma propriedade, função ou lambda (current).");
    const list = asList(values[0], "map");
    const callback = values[1];
    if (isLambda(callback)) return list.map((item, index) => applyLambda(callback, item, index, ctx));
    return list.map((item) => mapItem(item, asString(callback), ctx));
  }
  if (key === "filter") {
    if (values.length === 2 && isLambda(values[1])) {
      const callback = values[1];
      const list = asList(values[0], "filter");
      return list.filter((item, index) => asBoolean(applyLambda(callback, item, index, ctx)));
    }
    if (values.length === 4) {
      const list = asList(values[0], "filter");
      const property = asString(values[1]);
      const operator = asString(values[2]);
      return list.filter((item) => isRecord(item) && valueMatches(recordField(item, property), operator, plainValue(values[3])));
    }
    if (values.length === 3) {
      const list = asList(values[0], "filter");
      return list.filter((item) => valueMatches(item, asString(values[1]), plainValue(values[2])));
    }
    throw new Error("filter precisa de (lista, propriedade, operador, valor) para relações ou (lista, operador, valor) para listas.");
  }
  if (key === "reduce") {
    let list: FormulaValue[];
    let functionName: string;
    if (values.length === 2) {
      list = asList(values[0], "reduce");
      functionName = asString(values[1]);
    } else if (values.length === 3) {
      list = asList(values[0], "reduce").map((item) => (isRecord(item) ? recordField(item, asString(values[1])) : item));
      functionName = asString(values[2]);
    } else {
      throw new Error("reduce precisa de (lista, função) ou (lista, propriedade, função).");
    }
    return reduceList(list, functionName);
  }
  // B3: funções de lista com lambda (current/index).
  if (key === "find") {
    const callback = values[1];
    if (values.length !== 2 || !isLambda(callback)) throw new Error("find precisa de (lista, condição com current).");
    const list = asList(values[0], "find");
    for (let index = 0; index < list.length; index += 1) if (asBoolean(applyLambda(callback, list[index], index, ctx))) return list[index] ?? null;
    return null;
  }
  if (key === "findindex") {
    const callback = values[1];
    if (values.length !== 2 || !isLambda(callback)) throw new Error("findIndex precisa de (lista, condição com current).");
    const list = asList(values[0], "findIndex");
    for (let index = 0; index < list.length; index += 1) if (asBoolean(applyLambda(callback, list[index], index, ctx))) return index;
    return -1;
  }
  if (key === "some") {
    const callback = values[1];
    if (values.length !== 2 || !isLambda(callback)) throw new Error("some precisa de (lista, condição com current).");
    return asList(values[0], "some").some((item, index) => asBoolean(applyLambda(callback, item, index, ctx)));
  }
  if (key === "every") {
    const callback = values[1];
    if (values.length !== 2 || !isLambda(callback)) throw new Error("every precisa de (lista, condição com current).");
    return asList(values[0], "every").every((item, index) => asBoolean(applyLambda(callback, item, index, ctx)));
  }
  if (key === "count") {
    if (values.length === 1) return asList(values[0], "count").length;
    const callback = values[1];
    if (values.length === 2 && isLambda(callback)) {
      const list = asList(values[0], "count");
      return list.filter((item, index) => asBoolean(applyLambda(callback, item, index, ctx))).length;
    }
    throw new Error("count precisa de (lista) ou (lista, condição com current).");
  }
  // B3: toNumber, sign, repeat e link.
  if (key === "tonumber") {
    if (values.length !== 1) throw new Error("toNumber precisa de um argumento.");
    const value = values[0];
    if (value === null) return null;
    if (typeof value === "number") return value;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "string") {
      const cleaned = value.trim().replace(/[._\s]/g, "").replace(",", ".");
      const parsed = Number(cleaned);
      return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
  }
  if (key === "sign") {
    if (values.length !== 1) throw new Error("sign precisa de um número.");
    return Math.sign(asNumber(values[0], "número"));
  }
  if (key === "repeat") {
    if (values.length !== 2) throw new Error("repeat precisa de um texto e um número de repetições.");
    const times = asNumber(values[1], "repetições");
    if (!Number.isInteger(times) || times < 0) throw new Error("repeat precisa de um inteiro maior ou igual a zero.");
    return asString(values[0]).repeat(times);
  }
  if (key === "link") {
    if (values.length < 1 || values.length > 2) throw new Error("link precisa de uma URL e, opcionalmente, um rótulo: link(\"Rótulo\", \"https://…\").");
    const first = plainValue(values[0], "rótulo");
    if (typeof first !== "string") throw new Error("link precisa de textos.");
    const second = values[1] === undefined ? undefined : plainValue(values[1], "URL");
    if (second !== undefined && typeof second !== "string") throw new Error("link precisa de textos.");
    const url = typeof second === "string" ? second : first;
    const label = first;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) throw new Error("link precisa de uma URL com esquema (https://, mailto:, tel: …).");
    return { __link: true, url, label };
  }
  if (key === "lower" || key === "lowercase") return asString(values[0] ?? null).toLocaleLowerCase("pt-BR");
  if (key === "upper" || key === "uppercase") return asString(values[0] ?? null).toLocaleUpperCase("pt-BR");
  if (key === "trim") return asString(values[0] ?? null).trim();
  if (key === "split") {
    if (values.length !== 2) throw new Error("split precisa de dois argumentos.");
    return asString(values[0]).split(asString(values[1]));
  }
  if (key === "join") {
    if (values.length < 1 || values.length > 2 || !Array.isArray(values[0])) throw new Error("join precisa de uma lista e um separador opcional.");
    return values[0].map((value) => value === null ? "" : String(value)).join(values[1] === undefined ? "," : asString(values[1]));
  }
  if (key === "first" || key === "last") {
    if (!Array.isArray(values[0])) throw new Error(`${name} precisa de uma lista.`);
    return key === "first" ? values[0][0] ?? null : values[0].at(-1) ?? null;
  }
  if (key === "at") {
    if (values.length !== 2 || !Array.isArray(values[0])) throw new Error("at precisa de uma lista e um índice.");
    return values[0][asNumber(values[1])] ?? null;
  }
  // B3: funções de lista (unique, sort, reverse, slice, flat) — mesmo padrão de filter/map/some/every/find.
  if (key === "unique") {
    if (values.length !== 1) throw new Error("unique precisa de uma lista.");
    const seen = new Set<string>();
    const out: FormulaValue[] = [];
    for (const item of asList(values[0], "unique")) {
      const signature = JSON.stringify(item);
      if (!seen.has(signature)) { seen.add(signature); out.push(item); }
    }
    return out;
  }
  if (key === "sort") {
    if (values.length < 1 || values.length > 3) throw new Error('sort precisa de (lista) ou (lista, campo/ordem, ordem).');
    const list = asList(values[0], "sort");
    let field: string | null = null;
    let orderRaw = "asc";
    if (values.length === 2) {
      const second = asString(values[1], "ordem ou campo").toLocaleLowerCase("en-US").trim();
      if (["asc", "ascending", "desc", "descending"].includes(second)) orderRaw = second;
      else field = asString(values[1], "campo");
    } else if (values.length === 3) {
      field = asString(values[1], "campo");
      orderRaw = asString(values[2], "ordem").toLocaleLowerCase("en-US").trim();
      if (!["asc", "ascending", "desc", "descending"].includes(orderRaw)) throw new Error('sort: a ordem deve ser "asc" ou "desc".');
    }
    const descending = orderRaw === "desc" || orderRaw === "descending";
    const items = field
      ? list.map((item) => { if (!isRecord(item)) throw new Error(`sort: “${field}” só vale para lista de registros (relação).`); return item; })
      : list;
    // Com campo, ordena os registros pelo valor do campo (devolve os registros, não o campo).
    const sorted = [...items].sort((a, b) => (field ? compareValues(recordField(a as Record<string, FormulaValue>, field), recordField(b as Record<string, FormulaValue>, field)) : compareValues(a, b)));
    return descending ? sorted.reverse() : sorted;
  }
  if (key === "reverse") {
    if (values.length !== 1) throw new Error("reverse precisa de uma lista.");
    return [...asList(values[0], "reverse")].reverse();
  }
  if (key === "slice") {
    if (values.length < 2 || values.length > 3) throw new Error("slice precisa de (lista, início) ou (lista, início, fim).");
    const list = asList(values[0], "slice");
    const start = asNumber(values[1], "início");
    const end = values[2] === undefined ? undefined : asNumber(values[2], "fim");
    return list.slice(start, end);
  }
  if (key === "flat") {
    if (values.length !== 1) throw new Error("flat precisa de uma lista.");
    const list = asList(values[0], "flat");
    return list.flatMap((item) => (Array.isArray(item) ? item : [item]));
  }
  if (key === "now") {
    if (values.length !== 0) throw new Error("now não recebe argumentos.");
    return new Date().toISOString();
  }
  if (key === "dateadd" || key === "datesubtract") {
    if (values.length !== 3) throw new Error(`${name} precisa de uma data, quantidade e unidade.`);
    const date = new Date(asString(values[0], "data"));
    if (Number.isNaN(date.getTime())) throw new Error(`${name} precisa de uma data válida.`);
    const amount = asNumber(values[1]) * (key === "datesubtract" ? -1 : 1);
    const unit = normalizeDateUnit(values[2]);
    if (unit === "year") date.setUTCFullYear(date.getUTCFullYear() + amount);
    else if (unit === "quarter") date.setUTCMonth(date.getUTCMonth() + amount * 3);
    else if (unit === "month") date.setUTCMonth(date.getUTCMonth() + amount);
    else if (unit === "week") date.setUTCDate(date.getUTCDate() + amount * 7);
    else if (unit === "day") date.setUTCDate(date.getUTCDate() + amount);
    else if (unit === "hour") date.setUTCHours(date.getUTCHours() + amount);
    else if (unit === "minute") date.setUTCMinutes(date.getUTCMinutes() + amount);
    else throw new Error("Unidade de data não suportada.");
    return date.toISOString();
  }
  if (key === "parsedate") {
    const date = new Date(asString(values[0] ?? null));
    if (Number.isNaN(date.getTime())) throw new Error("A data não está no formato esperado.");
    return date.toISOString();
  }
  if (key === "datebetween") {
    if (values.length !== 3) throw new Error("dateBetween precisa de duas datas e uma unidade.");
    return dateBetween(values[0], values[1], values[2]);
  }
  if (key === "timestamp") {
    const date = new Date(asString(values[0] ?? null));
    if (Number.isNaN(date.getTime())) throw new Error("timestamp precisa de uma data válida.");
    return date.getTime();
  }
  if (key === "fromTimestamp") {
    const date = new Date(asNumber(values[0] ?? null));
    if (Number.isNaN(date.getTime())) throw new Error("fromTimestamp precisa de um timestamp válido.");
    return date.toISOString();
  }
  if (key === "formatdate") {
    if (values.length !== 2) throw new Error("formatDate precisa de uma data e um formato.");
    const date = new Date(asString(values[0], "data"));
    if (Number.isNaN(date.getTime())) throw new Error("formatDate precisa de uma data válida.");
    const parts: Record<string, string> = {
      YYYY: `${date.getUTCFullYear()}`,
      MM: `${date.getUTCMonth() + 1}`.padStart(2, "0"),
      DD: `${date.getUTCDate()}`.padStart(2, "0"),
      M: `${date.getUTCMonth() + 1}`,
      D: `${date.getUTCDate()}`,
      Y: `${date.getUTCFullYear()}`,
    };
    return asString(values[1], "formato").replace(/YYYY|MM|DD|M|D|Y/g, (token) => parts[token]);
  }

  if (["add", "subtract", "minus", "multiply", "divide", "mod", "pow", "abs", "round", "ceil", "floor", "sqrt", "cbrt", "exp", "ln", "log10", "log2", "min", "max", "sum", "mean", "median", "pi", "e"].includes(key)) {
    const numbers = numericArguments(values);
    let result: number;
    if (key === "pi") result = Math.PI;
    else if (key === "e") result = Math.E;
    else if (key === "add" || key === "sum") result = numbers.reduce((sum, value) => sum + value, 0);
    else if (key === "subtract" || key === "minus") { if (numbers.length !== 2) throw new Error(`${name} precisa de dois números.`); result = numbers[0] - numbers[1]; }
    else if (key === "multiply") { if (numbers.length !== 2) throw new Error("multiply precisa de dois números."); result = numbers[0] * numbers[1]; }
    else if (key === "divide") { if (numbers.length !== 2 || numbers[1] === 0) throw new Error("divide precisa de dois números e um divisor diferente de zero."); result = numbers[0] / numbers[1]; }
    else if (key === "mod") { if (numbers.length !== 2) throw new Error("mod precisa de dois números."); result = numbers[0] % numbers[1]; }
    else if (key === "pow") { if (numbers.length !== 2) throw new Error("pow precisa de dois números."); result = numbers[0] ** numbers[1]; }
    else if (key === "abs") result = Math.abs(asNumber(values[0] ?? null));
    else if (key === "round") {
      const value = asNumber(values[0] ?? null);
      const precision = values[1] === undefined ? 0 : asNumber(values[1]);
      const factor = 10 ** precision;
      result = Math.round(value * factor) / factor;
    } else if (key === "ceil") result = Math.ceil(asNumber(values[0] ?? null));
    else if (key === "floor") result = Math.floor(asNumber(values[0] ?? null));
    else if (key === "sqrt") result = Math.sqrt(asNumber(values[0] ?? null));
    else if (key === "cbrt") result = Math.cbrt(asNumber(values[0] ?? null));
    else if (key === "exp") result = Math.exp(asNumber(values[0] ?? null));
    else if (key === "ln") result = Math.log(asNumber(values[0] ?? null));
    else if (key === "log10") result = Math.log10(asNumber(values[0] ?? null));
    else if (key === "log2") result = Math.log2(asNumber(values[0] ?? null));
    else if (key === "min") result = numbers.length ? Math.min(...numbers) : 0;
    else if (key === "max") result = numbers.length ? Math.max(...numbers) : 0;
    else if (key === "mean") result = numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : 0;
    else if (key === "median") {
      const sorted = [...numbers].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      result = sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    } else throw new Error(`Função numérica não suportada: ${name}`);
    if (!Number.isFinite(result)) throw new Error("O cálculo não produziu um número finito.");
    return result;
  }
  throw new Error(`Função não suportada: ${name}`);
}

function evaluateExpression(expression: Expression, resolveProperty: (name: string) => FormulaValue, depth = 0, scope: Map<string, FormulaValue> = new Map()): FormulaValue {
  if (depth > MAX_DEPTH) throw new Error("O cálculo excedeu o limite de profundidade.");
  if (expression.kind === "literal") return expression.value;
  if (expression.kind === "array") return expression.values.map((item) => evaluateExpression(item, resolveProperty, depth + 1, scope));
  if (expression.kind === "property") return resolveProperty(expression.name);
  // B3: variável — escopo local (let/lets, current/index) ou atalho para propriedade da base.
  if (expression.kind === "variable") {
    const local = scope.get(expression.name);
    if (local !== undefined) return local;
    try {
      return resolveProperty(expression.name);
    } catch {
      throw new Error(`Variável não definida: ${expression.name}`);
    }
  }
  // B3: getter sem parênteses (getters de data, length, url/label, campo de registro).
  if (expression.kind === "member") return evaluateMember(evaluateExpression(expression.target, resolveProperty, depth + 1, scope), expression.name);
  if (expression.kind === "lambda") throw new Error("Lambdas (current) só podem aparecer dentro de map, filter, find, findIndex, some, every ou count.");
  if (expression.kind === "unary") {
    const value = evaluateExpression(expression.value, resolveProperty, depth + 1, scope);
    if (expression.operator === "!" || expression.operator === "not") return !asBoolean(value);
    if (expression.operator === "+") return asNumber(value);
    return -asNumber(value);
  }
  if (expression.kind === "conditional") return asBoolean(evaluateExpression(expression.condition, resolveProperty, depth + 1, scope))
    ? evaluateExpression(expression.yes, resolveProperty, depth + 1, scope)
    : evaluateExpression(expression.no, resolveProperty, depth + 1, scope);
  if (expression.kind === "binary") {
    const left = evaluateExpression(expression.left, resolveProperty, depth + 1, scope);
    if (expression.operator === "and" || expression.operator === "&&") return asBoolean(left) && asBoolean(evaluateExpression(expression.right, resolveProperty, depth + 1, scope));
    if (expression.operator === "or" || expression.operator === "||") return asBoolean(left) || asBoolean(evaluateExpression(expression.right, resolveProperty, depth + 1, scope));
    const right = evaluateExpression(expression.right, resolveProperty, depth + 1, scope);
    if (expression.operator === "+") return typeof left === "string" || typeof right === "string" ? `${left ?? ""}${right ?? ""}` : asNumber(left) + asNumber(right);
    if (expression.operator === "-") return asNumber(left) - asNumber(right);
    if (expression.operator === "*") return asNumber(left) * asNumber(right);
    if (expression.operator === "/") { if (asNumber(right) === 0) throw new Error("Não é possível dividir por zero."); return asNumber(left) / asNumber(right); }
    if (expression.operator === "%") return asNumber(left) % asNumber(right);
    if (expression.operator === "^") return asNumber(left) ** asNumber(right);
    if (["==", "===", "!=", "!=="].includes(expression.operator)) {
      const equal = Array.isArray(left) || Array.isArray(right) ? JSON.stringify(left) === JSON.stringify(right) : left === right;
      return expression.operator === "!=" || expression.operator === "!==" ? !equal : equal;
    }
    if (expression.operator === ">" || expression.operator === ">=" || expression.operator === "<" || expression.operator === "<=") {
      const comparison = typeof left === "number" && typeof right === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""), "en", { numeric: true });
      return expression.operator === ">" ? comparison > 0 : expression.operator === ">=" ? comparison >= 0 : expression.operator === "<" ? comparison < 0 : comparison <= 0;
    }
  }
  if (expression.kind === "call") {
    const name = expression.name.toLocaleLowerCase("en-US");
    if (name === "prop") {
      if (expression.arguments.length !== 1) throw new Error("prop precisa do nome de uma propriedade.");
      const propertyName = evaluateExpression(expression.arguments[0], resolveProperty, depth + 1, scope);
      if (typeof propertyName !== "string") throw new Error("prop precisa receber um nome entre aspas.");
      return resolveProperty(propertyName);
    }
    if (name === "if") {
      if (expression.arguments.length !== 3) throw new Error("if precisa de três argumentos.");
      const condition = asBoolean(evaluateExpression(expression.arguments[0], resolveProperty, depth + 1, scope));
      return evaluateExpression(expression.arguments[condition ? 1 : 2], resolveProperty, depth + 1, scope);
    }
    if (name === "ifs") {
      if (expression.arguments.length < 3) throw new Error("ifs precisa de uma condição, um valor e um resultado padrão.");
      for (let index = 0; index + 1 < expression.arguments.length - 1; index += 2) {
        if (asBoolean(evaluateExpression(expression.arguments[index], resolveProperty, depth + 1, scope))) return evaluateExpression(expression.arguments[index + 1], resolveProperty, depth + 1, scope);
      }
      return evaluateExpression(expression.arguments.at(-1)!, resolveProperty, depth + 1, scope);
    }
    // B3: let/lets — pares (nome, valor) + expressão final (paridade Notion: let(radius, 4, round(pi() * radius ^ 2))).
    if (name === "let" || name === "lets") {
      if (expression.arguments.length < 3 || expression.arguments.length % 2 === 0) throw new Error(`${name} precisa de (nome, valor, expressão): let(nome, valor, …).`);
      const pairs = (expression.arguments.length - 1) / 2;
      let assigned: FormulaValue = null;
      for (let pair = 0; pair < pairs; pair += 1) {
        const nameExpression = expression.arguments[pair * 2];
        if (nameExpression.kind !== "variable") throw new Error(`${name}: o nome da variável deve ser um identificador (ex.: let(total, 5, total * 2)).`);
        assigned = evaluateExpression(expression.arguments[pair * 2 + 1], resolveProperty, depth + 1, scope);
        scope.set(nameExpression.name, assigned);
      }
      return evaluateExpression(expression.arguments.at(-1)!, resolveProperty, depth + 1, scope);
    }
    const lambdaFunction = LAMBDA_FUNCTIONS.has(name) ? name : null;
    const values: Evaluable[] = expression.arguments.map((item, position) => toCallbackValue(item, lambdaFunction !== null && position === 1 && expression.arguments.length === 2, resolveProperty, depth, scope));
    return evaluateCall(expression.name, values, { depth: depth + 1, resolveProperty, scope });
  }
  if (expression.kind === "method") {
    const lambdaFunction = LAMBDA_FUNCTIONS.has(expression.name.toLocaleLowerCase("en-US")) ? expression.name : null;
    const receiver = evaluateExpression(expression.target, resolveProperty, depth + 1, scope);
    const arguments_: Evaluable[] = expression.arguments.map((item, position) => toCallbackValue(item, lambdaFunction !== null && expression.arguments.length === 1 && position === 0, resolveProperty, depth, scope));
    return evaluateCall(expression.name, [receiver, ...arguments_], { depth: depth + 1, resolveProperty, scope });
  }
  return null;
}

/** B3: argumento em slot de callback vira lambda implícita quando referencia variáveis (current/index). */
function toCallbackValue(item: Expression, isCallbackSlot: boolean, resolveProperty: (name: string) => FormulaValue, depth: number, scope: Map<string, FormulaValue>): Evaluable {
  if (isCallbackSlot && (item.kind === "lambda" || usesVariable(item))) {
    if (item.kind === "lambda") return { __lambda: true, parameters: item.parameters, body: item.body };
    return { __lambda: true, parameters: ["current", "index"], body: item };
  }
  return evaluateExpression(item, resolveProperty, depth + 1, scope);
}

export function evaluateFormula(expression: string, resolveProperty: (name: string) => FormulaValue): FormulaEvaluation {
  try {
    if (!expression.trim()) return { value: null };
    const parsed = new Parser(tokenize(expression)).parse();
    return { value: evaluateExpression(parsed, resolveProperty) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Fórmula inválida." };
  }
}

const SUPPORTED_FORMULA_FUNCTIONS = new Set([
  "and", "or", "not", "if", "ifs", "empty", "length", "format", "contains", "includes", "substring", "replace",
  "literalreplace", "replacetext", "match", "matchall", "test", "map", "filter", "reduce",
  // B3: listas com lambda (current/index), toNumber/sign/repeat/link, let/lets e getters.
  "find", "findindex", "some", "every", "count", "let", "lets", "tonumber", "sign", "repeat", "link",
  // B3: funções de lista (unique, sort, reverse, slice, flat).
  "unique", "sort", "reverse", "slice", "flat",
  "year", "month", "day", "date", "weekday", "hour", "minute", "second", "millisecond", "week",
  "url", "label", "name", "email",
  "lower", "lowercase", "upper", "uppercase", "trim", "split", "join", "first", "last", "at", "now", "dateadd",
  "datesubtract", "parsedate", "datebetween", "timestamp", "fromtimestamp", "formatdate", "add", "subtract", "minus",
  "multiply", "divide", "mod", "pow", "abs", "round", "ceil", "floor", "sqrt", "cbrt", "exp", "ln", "log10",
  "log2", "min", "max", "sum", "mean", "median", "pi", "e",
]);

function validateExpressionTree(expression: Expression, propertyNames: Set<string>, scope: Set<string> = new Set()): string | null {
  if (expression.kind === "array") {
    for (const item of expression.values) { const error = validateExpressionTree(item, propertyNames, scope); if (error) return error; }
    return null;
  }
  if (expression.kind === "unary") return validateExpressionTree(expression.value, propertyNames, scope);
  if (expression.kind === "binary") {
    const leftError = validateExpressionTree(expression.left, propertyNames, scope);
    if (leftError) return leftError;
    const rightScope = new Set(scope);
    collectLetNames(expression.left, rightScope);
    return validateExpressionTree(expression.right, propertyNames, rightScope);
  }
  if (expression.kind === "conditional") {
    const conditionError = validateExpressionTree(expression.condition, propertyNames, scope);
    if (conditionError) return conditionError;
    const branchScope = new Set(scope);
    collectLetNames(expression.condition, branchScope);
    return validateExpressionTree(expression.yes, propertyNames, branchScope)
      ?? validateExpressionTree(expression.no, propertyNames, branchScope);
  }
  // B3: lambda — o corpo valida com current/index no escopo.
  if (expression.kind === "lambda") {
    const lambdaScope = new Set(scope);
    for (const parameter of expression.parameters) lambdaScope.add(parameter);
    return validateExpressionTree(expression.body, propertyNames, lambdaScope);
  }
  // B3: variável — definida por let/lets (escopo), lambda ou atalho de propriedade.
  if (expression.kind === "variable") {
    if (scope.has(expression.name)) return null;
    if (propertyNames.has(expression.name.toLocaleLowerCase("pt-BR"))) return null;
    return `Variável não definida: ${expression.name}`;
  }
  // B3: getter sem parênteses.
  if (expression.kind === "member") {
    const memberName = expression.name.toLocaleLowerCase("en-US");
    // Paridade com o runtime: registro (linha de relação) aceita qualquer campo
    // via recordField. Só current/index (e let) e funções que devolvem um
    // registro único (find/first/last/at) abrem esse conjunto — propriedade da
    // base em Relação resolve para lista, onde o runtime só aceita os getters.
    const target = expression.target;
    const targetIsRow = target.kind === "variable" && scope.has(target.name)
      ? true
      : (target.kind === "call" || target.kind === "method") && ROW_FUNCTIONS.has(target.name.toLocaleLowerCase("en-US"));
    if (!MEMBER_NAMES.has(memberName) && !targetIsRow) return `Membro não suportado: ${expression.name}`;
    return validateExpressionTree(target, propertyNames, scope);
  }
  if (expression.kind === "method") {
    const methodName = expression.name.toLocaleLowerCase("en-US");
    if (!SUPPORTED_FORMULA_FUNCTIONS.has(methodName)) return `Método não suportado: ${expression.name}`;
    const targetError = validateExpressionTree(expression.target, propertyNames, scope);
    if (targetError) return targetError;
    const argumentScope = new Set(scope);
    collectLetNames(expression.target, argumentScope);
    let error: string | null = null;
    expression.arguments.forEach((item, position) => {
      const isCallbackSlot = LAMBDA_FUNCTIONS.has(methodName) && expression.arguments.length === 1 && position === 0;
      const itemScope = isCallbackSlot ? withLambdaScope(argumentScope) : argumentScope;
      if (!error) error = validateExpressionTree(item, propertyNames, itemScope);
      if (!error) collectLetNames(item, argumentScope);
    });
    return error;
  }
  if (expression.kind === "call") {
    const name = expression.name.toLocaleLowerCase("en-US");
    if (name === "prop") {
      if (expression.arguments.length !== 1 || expression.arguments[0].kind !== "literal" || typeof expression.arguments[0].value !== "string") return 'Use prop("Nome da propriedade").';
      const propertyName = expression.arguments[0].value.toLocaleLowerCase("pt-BR");
      return propertyNames.has(propertyName) ? null : `A propriedade “${expression.arguments[0].value}” não existe nesta base.`;
    }
    if (!SUPPORTED_FORMULA_FUNCTIONS.has(name)) return `Função não suportada: ${expression.name}`;
    if ((name === "let" || name === "lets") && (expression.arguments.length < 3 || expression.arguments.length % 2 === 0)) return `${name} precisa de (nome, valor, expressão): let(nome, valor, …).`;
    let error: string | null = null;
    const argumentScope = new Set(scope);
    expression.arguments.forEach((item, position) => {
      if (name === "let" || name === "lets") {
        const isNameSlot = position % 2 === 0 && position < expression.arguments.length - 1;
        if (isNameSlot && item.kind === "variable") {
          argumentScope.add(item.name);
          return;
        }
        if (!error) error = validateExpressionTree(item, propertyNames, argumentScope);
        return;
      }
      const isCallbackSlot = LAMBDA_FUNCTIONS.has(name) && position === 1 && expression.arguments.length === 2;
      const itemScope = isCallbackSlot ? withLambdaScope(argumentScope) : argumentScope;
      if (!error) error = validateExpressionTree(item, propertyNames, itemScope);
      if (!error) collectLetNames(item, argumentScope);
    });
    return error;
  }
  return null;
}

/** Escopo do corpo de uma lambda: current e index disponíveis. */
function withLambdaScope(scope: Set<string>): Set<string> {
  const lambdaScope = new Set(scope);
  lambdaScope.add("current");
  lambdaScope.add("index");
  return lambdaScope;
}

export function validateFormula(expression: string, propertyNames: string[]): string | null {
  try {
    if (!expression.trim()) return "Informe uma expressão para a fórmula.";
    const parsed = new Parser(tokenize(expression)).parse();
    const allowedProperties = new Set(propertyNames.map((name) => name.toLocaleLowerCase("pt-BR")));
    return validateExpressionTree(parsed, allowedProperties);
  } catch (error) {
    return error instanceof Error ? error.message : "Fórmula inválida.";
  }
}

export function formatFormulaValue(value: FormulaValue): string {
  if (value === null) return "";
  if (Array.isArray(value)) return value.map(formatFormulaValue).join(", ");
  if (isLink(value)) return value.label || value.url;
  if (isRecord(value)) {
    const name = recordField(value, "Nome");
    return typeof name === "string" && name ? name : JSON.stringify(value);
  }
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "number") return Number.isInteger(value) ? value.toLocaleString("pt-BR") : value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  return value;
}
