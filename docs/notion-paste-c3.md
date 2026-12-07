# ADR — C3: colagem do clipboard do Notion real (protocolo v3)

**Data:** 07/12/2026 · **Status:** aceito (implementado e testado em produção)

## Contexto
O colar universal (`webPaste.ts`) cobre HTML genérico, mas o clipboard do Notion
7.40+ tem quatro MIMEs e um HTML com quirks próprios. Capturas reais do
`app.notion.com` (páginas com callouts em colunas, toggles, tabelas, listas
aninhadas e subpage links) estão em
`Shared/zotion/clipboard-capture-notion-2026-12-07.md` e
`Shared/zotion/clipboard-capture-notion-2026-12-07-v3-analise.md`.

## MIMEs do clipboard
| MIME | Uso |
|---|---|
| `text/_notion-blocks-v3-production` | JSON estruturado (blocos + subtrees) |
| `text/_notion-page-source-production` | id/tabela/spaceId da página de origem |
| `text/html` | HTML completo — **fonte primária** |
| `text/plain` | Markdown (links perdem a href) |

## Decisão
1. **Detecção:** presença do MIME v3 (ou page-source) em `clipboardData.types`
   ativa o parser do Notion em `pasteBlock` (entre o rich-copy interno e o
   caminho HTML genérico).
2. **HTML é a fonte primária.** Medições nas capturas mostraram que o array
   `blocks[]` do JSON v3 é **incompleto**: omitiu callouts e subpage links que
   existem no HTML (provavelmente synced blocks / blocos cujos subtrees não
   foram embutidos). O HTML é completo e semântico.
3. **`notionHtmlToBlocks`** interpreta os quirks do Notion no HTML:
   - Callout = marcadores **literais** `<aside>`/`</aside>` em parágrafos; o
     emoji do ícone é a primeira linha após o marcador. O fechamento pode estar
     em `<p>` próprio **ou dentro do último `<li>`** (após `<br>`).
   - Toggle standalone = `<li>` com múltiplos `<p>` (sem lista aninhada).
   - Lista aninhada (`<ul>` em `<li>`) → `children` (B1).
   - `<br>` dentro de bloco → `\n` no texto.
   - Tipos já cobertos pelo genérico seguem iguais: h1–h3, p, ul/ol (+checkbox
     → todo), blockquote, pre/code (language), table (markdown), img, hr, link.
   - Callout do Zotion é de linha única: o primeiro conteúdo entra no destaque
     (com `calloutIcon`); o restante vira blocos irmãos logo depois.
4. **`parseNotionBlocksV3`** é o parser do JSON v3, usado como **fallback**
   (quando o HTML está ausente/estriado) e cobre os blocos proprietários:
   `toggle` (clássico e de heading via `format.toggleable`), `callout`
   (`format.page_icon`), `column_list`/`column`, `table`/`table_row`, `code`
   (com `language`), `to_do_list` (com `checked`), `image`, `bookmark`,
   `equation`, `embed`, `quote`, sync block, e subpage link (entry só com
   `blockId`, resolvido pelo anchor do HTML: a URL embute o id da página).
5. **Aprimoramento com v3** (`enrichNotionBlocksFromV3`): quando o HTML foi a
   fonte, o v3 preenche o que ele não carrega — linguagem de blocos `code` e
   estado `checked` de todo (match por texto normalizado).

## Limitações aceitas
- **Colunas** (`column_list`): o Zotion não tem tipo de duas colunas; o
  conteúdo é aplainado na ordem das colunas (mesma perda do HTML do Notion).
- **Toggle de heading** (`format.toggleable` em `sub_header`): no caminho
  HTML vira heading comum (o HTML não preserva o estado); no caminho v3 vira
  `toggle` com filhos.
- **Data** (mark `["d", {...}]`): vira texto em pt-BR ("5 de dezembro de 2026"),
  formatação determinística (sem `toLocaleDateString`, que varia por fuso/ICU).
- Células de tabela rich viram texto puro no markdown (igual ao colar genérico).
- Subpage link sem anchor correspondente no HTML é ignorado no fallback v3.

## Risco / rollback
Modulo novo + hook de ~10 linhas em `BlockEditor.pasteBlock`. Sem o MIME v3 o
comportamento é idêntico ao anterior (o caminho genérico não muda).
