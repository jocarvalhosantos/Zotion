# Dossiê RE 4 — Motor de fórmulas: Zotion vs Notion real

> Sprint 3, Grupo 4 (dossiês RE). Data: 2026-12-06. Autor: DEV (squad Hitss AI).
> Pergunta: o que o motor atual do Zotion já cobre vs o Notion real; funções faltantes e limitações.
> Base: código em `src/formulas.ts` + `src/database.ts` (estado pós-Sprint 2, commit 762ccdd) e documentação pública do Notion.

## 1. Gramática (o que a linguagem do Zotion aceita)

- **Literals**: strings (`"…"`, `'…'` com escapes `\n \r \t \\ \" \'`), números, `true`/`false`/`null`, arrays `[1, 2]`.
- **Propriedades**: `prop("Nome da propriedade")` — resolução insensível a acento/caixa; em relações devolve **array de registros de linha** (cada registro é `Record<Nome, valor>`), o que habilita `map/filter/reduce` sobre relações.
- **Operadores**: `+ - * / % ^`, `==`/`!=`/`===`/`!==` (comparem arrays por JSON), `>`/`>=`/`<`/`<=` (numérico se ambos números, senão `localeCompare` com `numeric: true`), `&&` `||` `!`, ternário `cond ? a : b`.
- **Controle**: `if(c, a, b)` e `ifs(c1, v1, c2, v2, …, default)` — cadeia elif numérica de chamadas (o Notion só tem `if` aninhável).
- **Erros**: `evaluateFormula` nunca lança — devolve `{ error: "mensagem em PT" }`; o salvamento valida com `validateFormula` (funções não suportadas e propriedades inexistentes viram erro antes de salvar). Recursão/ciclo protegido por `depth` e `stack`.
- **Funções por método**: `expressão.metodo(…)` é suportado pelo parser (`"a".upper()`, `prop("Rel").map("Qtd")`).

## 2. Catálogo de funções (listas exatas de `SUPPORTED_FORMULA_FUNCTIONS`)

| Grupo | Funções |
|---|---|
| Lógica | `and`, `or`, `not`, `if`, `ifs`, `empty` |
| Texto | `length`, `contains`/`includes`, `substring`, `replace` (**regex** com `g`), `literalReplace`/`replaceText` (literal), `lower`/`lowercase`, `upper`/`uppercase`, `trim`, `split`, `join`, `first`, `last`, `at`, `format` |
| Regex | `test(padrão)`, `match(padrão)`, `matchAll(padrão)` |
| Listas | `map(lista/relação, "prop")`, `filter(lista, "prop"?, op?, valor?)`, `reduce(lista, "prop"?, fn)` com `sum add average mean median min max count count unique first last join` |
| Datas | `now`, `dateAdd`/`dateSubtract(data, n, unidade)`, `dateBetween(a, b, unidade)`, `parsedate`, `timestamp`, `fromTimestamp`, `formatDate(data, "YYYY-MM-DD…")` (tokens `YYYY MM DD M D Y`; **UTC**) |
| Matemática | `add subtract minus multiply divide mod pow abs round ceil floor sqrt cbrt exp ln log10 log2 min max sum mean median pi e` |
| Unidades de data | **singular e plural** (`day`/`days`, `month`/`months`, …) via `normalizeDateUnit` — paridade adicionada na Sprint 2 G4 |

## 3. Integração com o banco (em `src/database.ts`)

- **Rollup**: `Count all/values/unique/empty/not empty`, `Percent empty/not empty`, `Sum/Average/Median/Min/Max/Range` (numérico), `Earliest/Latest` (data), `Show original/unique values`; **alvo pode ser Number, Date, Rollup ou Formula** (rollup-sobre-rollup/fórmula — Sprint 2 G4, com proteção NaN→null no aninhado).
- **Formula**: `formulaToDatabaseValue` serializa records/arrays via `formatFormulaValue`; propriedades de fórmula resolvem recursivamente via `evaluateFormula` quando referenciadas por rollup.

## 4. Cobertura vs Notion real (documentação pública)

| Recurso | Notion real | Zotion | Status |
|---|---|---|---|
| `property("…")` | ✓ | `prop("…")` | ✓ equivalente (nome diferente, documentado na UI) |
| `if`/`and`/`or`/`not`/`empty` | ✓ | ✓ + `ifs` | ✓ (Zotion além: elif) |
| `dateBetween`, `dateAdd`, `formatDate` | ✓ | ✓ | ✓ (Zotion: `dateSubtract` explícito; Notion usa quantidade negativa) |
| Texto: `upper/lower/contains/slice/replace/split/length` | ✓ | ✓ (`substring`, `literalReplace`) | ✓ |
| `startsWith` / `endsWith` | ✓ | **não tem** | **Gap** (trivial de adicionar) |
| Regex em fórmula (`match/test`) | não exposto publicamente | ✓ | ✓ (Zotion além) |
| Agregações em relação (`countUnique`, `listLength`) | ✓ | ✓ via `reduce(Rel, "p", "count unique")` / `length` | ✓ caminho diferente |
| `map`/`filter`/`reduce` sobre relação | não exposto publicamente | ✓ | ✓ (Zotion além) |
| Fórmulas por **tipo de resultado** (date, select, number…) | ✓ (property type "Formula" com tipo de saída) | saída sempre serializada como texto | **Gap** (limitação conhecida) |
| Formatação rica dentro do resultado da fórmula | parcial (ex.: `formatDate`) | texto plano | **Gap** |
| Erros por linha com mensagem | ✓ | ✓ (PT, por linha, sem derrubar a view) | ✓ |
| Proteção contra referência circular | ✓ | ✓ (`stack`/`depth`) | ✓ |
| Funções de pessoa/e-mail/URL (tipos específicos) | ✓ | tipos não existem no Zotion | Fora de escopo (modelo de dados) |

## 5. Limitações conhecidas do Zotion (documentar para o produto)

1. **Fuso horário**: datas da fórmula são tratadas em **UTC** (`toISOString`, tokens em `getUTC*`). Datas de propriedade `Date` do banco podem virar com fuso local — `formatDate`/`dateBetween` podem divergir do esperado em datas próximas de meia-noite. **Candidato a bug report do QA.**
2. **`formatDate`** só suporta `YYYY MM DD M D Y` — sem hora/minuto/segundos nem tokens de dia-da-semana/mês-abreviado (o `formatDateTime` do banco usa outro caminho, `formatDateTime` em `database.ts`).
3. **`parsedate`** depende de `new Date(string)` do browser (ISO + formatos comuns; "DD/MM/YYYY" **não** é confiável).
4. **`replace` é regex** desde a Sprint 2 G4 (comportamento literal movido para `literalReplace`). Fórmulas antigas com caracteres especiais no padrão podem mudar de resultado — mudança documentada no commit b040ce1.
5. **Nomes de propriedade com acento**: a *expressão* do usuário precisa referenciar via `prop("Nome")` (string), nunca identificador nu — o tokenizer só aceita `[A-Za-z_][A-Za-z0-9_]*` em identificadores.
6. Sem funções definidas pelo usuário, sem rede, sem efeitos colaterais — alinhado com o Notion (fórmula = pura).

## Fontes

- Código: `src/formulas.ts` (tokenizador, parser, `evaluateCall`, `SUPPORTED_FORMULA_FUNCTIONS`), `src/database.ts` (`evaluateRollup`, `evaluateFormula`, `rollupTargetValue`), testes `formulas.test.ts`/`database.test.ts` (71 testes, 13 novos na Sprint 2 G4).
- Notion (docs públicas de fórmula): developers.notion.com / notion.com/help/formulas (funções e tipos de fórmula).
