# Dossiê RE 2 — Clipboard do Notion (formato HTML)

> Sprint 3, Grupo 4 (dossiês RE). Data: 2026-12-06. Autor: DEV (squad Hitss AI).
> Escopo pedido: validar o formato HTML atual do clipboard do Notion (referência: 7.40) e documentar gaps contra o parser do Zotion (#4b).
> **Limitação de método:** sem acesso a uma conta Notion neste ambiente, a validação foi feita por engenharia reversa pública documentada (REA, jul/2026, sobre Desktop 7.6.1 e assets web) e por REs de 2021 (web/desktop da época). Diferenças exatas entre 7.40 e 7.6.1 não puderam ser verificadas — marcado como "não verificado".

## 1. O que vai no clipboard

Ao copiar no Notion, o editor grava **vários formatos simultâneos**:

| MIME | Conteúdo |
|---|---|
| `text/plain` | Texto puro (fallback universal) |
| `text/html` | HTML renderizado da seleção **+ comentário `<!-- notionvc: <copy-id> -->`** |
| `text/uri-list` | URLs (links copiados) |
| `text/_notion-blocks-v3-production` (web, jul/2026; `v2` em REs de 2021) | **Dados estruturados dos blocos** (JSON da sub-árvore) |
| `text/_notion-text-production` | Texto interno com formatação (sem rede) |

## 2. O "virtual clipboard" (achado central do REA)

O HTML sozinho **não** carrega os blocos. O mecanismo (Desktop 7.6.1 + assets web, jul/2026):

1. Copy: o Notion salva localmente um registro `{ id: <copy-id>, mimeTypes: { "text/_notion-blocks-v3-production": <bloco estruturado> } }` e injeta `<!-- notionvc: <copy-id> -->` no HTML do clipboard.
2. Paste **dentro** do Notion: o editor lê o `copy-id` do HTML, consulta o registro local; ID coincidente → restaura os dados estruturados (blocos inteiros). Entrada expirada/ausente → cai no HTML/texto puro.
3. No desktop, a gravação no clipboard passa por IPC (`notion:clipboard:write`) até `electron.clipboard.write`.

Implicação: **copiar→colar fora do Notion nunca restaura a estrutura** — só o HTML genérico. Isso é exatamente o caminho que o #4b do Zotion consome.

## 3. Formato do HTML (o que o #4b precisa parsear)

- Estrutura dominada por `<div>` por bloco/linha; inline com `<strong>`, `<em>`, `<a href>`, `<code>`, `<pre>`.
- Tabelas vêm como `<table>`/`<tr>`/`<th>`/`<td>` (ou, via caminho Markdown, o parser interno monta `table · headerRow` + `table_row.cells`).
- Headings `<h1>`–`<h3>`, listas `<ul>`/`<ol>`/`<li>`, todo-list com checkbox no `<li>` (com `aria-checked`/classe em algumas versões).
- O bloco de título da página pode aparecer como `<h1>` ou div com classe `notion-*` (classe específica varia por versão — **não verificado** para 7.40).
- Rich text interno (fonte do editor): tokens `[["texto"], ["bold", [["b"]]]]` — `b` bold, `i` italic, `a` link; no HTML vira as tags correspondentes.

## 4. Comportamentos de paste documentados (RE 2021, ainda relevantes)

- **Multi-linha** → parseia `text/html` e restaura formatação.
- **Linha única** → tratado como texto puro, **toda a formatação é perdida** (limitação histórica).
- Paste interno de *bloco* (copiado no próprio Notion) requer rede em web (`syncRecordValues`) para buscar o sub-árvore; texto puro interno não precisa.
- Undo/redo: transações com `invertedOperations` em `revisionStack`.

## 5. Gaps do parser do Zotion (#4b) contra esse formato

| Item | Notion | Zotion #4b (plano) | Gap / ação |
|---|---|---|---|
| `<!-- notionvc: id -->` + dados estruturados locais | Sim (v2/v3) | Não consumível (dados ficam no app Notion) | **Gap aceitável**: fora do Notion só há HTML; documentar. |
| Headings h1–h3 | Sim | headings Zotion | Coberto |
| `<strong>`/`<em>`/`<code>` inline | Sim | Zotion usa rich (HTML inline) nos blocos | Coberto (preservar inline no text/rich) |
| Links | `<a href>` | Zotion tem rich link + bloco bookmark | Coberto no texto; bookmark opcional |
| Listas ul/ol | Sim | bulleted/numbered | Coberto |
| Todo (checkbox) | `<li>` + checkbox | `todo` | Coberto se o parser detectar `input[type=checkbox]` ou `aria-checked` |
| Tabelas | `<table>` | tabela markdown inline | Coberto (converter `th/td` → `\| … \|`) |
| Código `<pre><code class="language-x">` | Sim | bloco `code` com language | Coberto |
| Imagens `<img src>` | Sim (URL) | bloco `image` via URL | Coberto (URL; upload local só p/ colagem de imagem nativa) |
| Formatação de linha única | Perde no Notion | Zotion pode fazer melhor | Diferencial a favor |
| Quote/callout | `<blockquote>` / div callout | `quote` / `callout` | Quote coberto; callout é inferência (best-effort) |

## 6. Recomendações

1. Priorizar `text/html` do clipboard; só cair em `text/plain` quando HTML ausente (e nesse caso tratar multi-linha como parágrafos, não "linha única = plain").
2. Sanitizar com DOMPurify (política: permitir h1-h3, p, div, ul/ol/li, strong/em/u/s, a[href], code/pre, table/tr/th/td, img[src,alt], blockquote, input[checkbox] só para todo).
3. Registrar o `notionvc` id como gap documentado (restauração estruturada é exclusiva do app Notion).
4. Validar contra 7.40 real quando houver acesso a conta (copiar amostra: heading, lista, tabela, todo, código, link) e salvar o HTML bruto em `docs/clipboard-samples/` para regressão.

## Fontes

- REA (2026) — "How Notion copies text and HTML" (Desktop 7.6.1, `app.asar`; assets web cacheados 13/jul/2026, MIME v3): rea.tools/showcase/notion
- Yuexun Jiang (2021) — "How the Notion Editor Works" (MIMEs v2, regra linha-única, tokens de formatação): yuexunj.com/how-the-notion-editor-works
- BestHub (2021) — "Understanding Notion's Block-Based Editor Architecture" (MIME interno, markdown→HTML p/ clipboard): besthub.dev
- Anupam Haldkar (X, 2026) — "ID no HTML aponta para dados de bloco salvos localmente": x.com/AnupamHaldkar/status/2111699626848063521
