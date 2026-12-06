# Dossiê RE 3 — Block token / block ID do Notion

> Sprint 3, Grupo 4 (dossiês RE). Data: 2026-12-06. Autor: DEV (squad Hitss AI).
> Pergunta: como o Notion identifica blocos unicamente (UUIDs, ordenação, children)?

## 1. Identificação

- **UUID v4** para todo bloco (páginas, parágrafos, linhas de banco — tudo é bloco).
- Duas notações da mesma ID:
  - **API pública**: com hífens — `"7af38973-3787-41b3-bd75-0ed3a1edfac9"` (campo `id` do objeto Block).
  - **URL do produto**: 32 hex **sem hífens**, no fim do URL (`https://www.notion.so/<workspace>/<pageId-32hex>?v=…`). Ferramentas de terceiros normalizam aceitando as duas (com ou sem hífens).
- Páginas e blocos **compartilham o mesmo espaço de IDs** — uma página é um bloco tipo `page`.
- Cada bloco carrega `version` (inteiro lógico) usado pelo mecanismo de detecção de mudança (MessageStore notifica; cliente compara e re-fetch via `syncRecordValues`).

## 2. Atributos de um bloco (modelo oficial 2021)

| Atributo | Papel |
|---|---|
| `id` | Identificador único (UUID v4) |
| `type` | Como renderizar/interpretar (`text`, `to_do`, `heading_2`, `page`, `table_row`, …) |
| `properties` | Map de atributos (`title` = conteúdo rico; `checked`, `url`, `source`, …) |
| `content` | **Downward pointers**: array ordenado de IDs dos filhos (a "árvore de render") |
| `parent` | **Upward pointer**: ID do pai — usado para permissão (evita buscar a árvore toda de `content`) |
| `version` | Versão do registro p/ sync |

- `content` (filhos) e `parent` (pai) se espelham, com poucos edge cases. Mudar `type` **não** altera `properties`/`content` — "Turn into" só troca o rótulo e o render (ex.: `checked` sobrevive a conversões).
- **Synced blocks**: cópias carregam `synced_from` = ID do bloco original (nulo no original).

## 3. Ordenação e mutações

- Ordem dos filhos é a posição no array `content`. O RE 2021 do cliente identificou ops de list:
  - `listBefore(targetId, position)` / `listAfter(targetId, position)` — inserir em relação a um irmão;
  - `listRemove(id)`; `set` (criar/reescrever o bloco — a edição de texto **substitui o valor inteiro do título** a cada tecla, o que torna blocos longos lentos);
  - `update` (trocar campo, ex.: `parent`).
- Criar bloco novo = 4 ops: `set` (bloco novo) + `update` (linkar pai) + `listAfter` (posicionar) + `set` (conteúdo inicial).
- API pública expõe a mesma semântica: `GET /block/{id}/children` (paginado) e `PATCH /block/{id}/children` (append); mover/reordenar é delete + append na prática.

## 4. O "block token" do clipboard (ponte com o Dossiê 2)

- O HTML copiado carrega `<!-- notionvc: <copy-id> -->`; esse `copy-id` **não é** o ID do bloco — é uma chave temporária local que aponta para os dados estruturados salvos sob `text/_notion-blocks-v3-production`.
- Ou seja: o Notion tem **dois identificadores** — o ID canônico do bloco (persistente, na URL/API) e o token efêmero de clipboard (volátil, só restaura dentro do próprio app).

## 5. Implicações para o Zotion

| Conceito Notion | Zotion hoje | Observação |
|---|---|---|
| UUID v4 32-hex | IDs com prefixo legível (`block-…`, `page-…`, `workspace-…`) via `makeId()` | Diferença deliberada: legibilidade em debug; função equivalente de unicidade OK |
| `content` ordered array + `parent` | `blocks[]` na página + `parentPageId` | Mesmo desenho (downward array + upward pointer) |
| `version` por registro | `updatedAt` por record no IDB + `pageHistory` | LWW mais simples; suficiente p/ escopo local |
| Ops `listBefore/listAfter` | `moveBlock` (index) | Sem necessidade de ops remotas (sem servidor) |
| `synced_from` | Não existe | Fora de escopo (databases/synced blocks ignorados no import — documentado) |
| Token de clipboard | Não existe | O #4b do Zotion não precisa: ele consome HTML genérico; token é exclusivo do app Notion |

## Fontes

- Notion (2021) — "The data model behind Notion's flexibility": notion.com/blog/data-model-behind-notion
- Notion API — referência `Block` (id UUIDv4, parent, children paginados): developers.notion.com/reference/block
- Notion API — `Parent` (block_id UUID): developers.notion.com/reference/parent-object
- Yuexun Jiang (2021) — RE: ops `set/update/listBefore/listAfter/listRemove`, `revisionStack`: yuexunj.com/how-the-notion-editor-works
- REA (2026) — clipboard: `notionvc` + `text/_notion-blocks-v3-production`: rea.tools/showcase/notion
- fictty.com/data-model/notion — `synced_from` nos synced blocks
