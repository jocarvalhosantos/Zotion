# Dossiê RE 1 — Protocolo de sync do Notion

> Sprint 3, Grupo 4 (dossiês RE). Data: 2026-12-06. Autor: DEV (squad Hitss AI).
> Fontes: artigos oficiais de engenharia do Notion (2021 e 2026) e engenharia reversa pública de clientes.

## 1. Modelo de dados e operações

- Tudo no Notion é um **bloco** (registro persistente): `id` (UUID v4), `type`, `properties` (ex.: `title`, `checked`), `content` (array ordenado de IDs dos filhos — "downward pointers") e `parent` (ID do pai — "upward pointer", usado para permissões).
- Toda edição vira uma **operação** (`op`) — o RE do cliente 2021 identificou `set`, `update`, `listBefore`, `listAfter`, `listRemove`. Múltiplas ops são agrupadas numa **transação** atômica.
- O cliente aplica a transação localmente em milissegundos (o editor nunca espera o servidor) e empilha a transação na **TransactionQueue** (persistida em IndexedDB/SQLite) até o servidor confirmar ou rejeitar.

## 2. Pipeline de gravação (sem backend à vista do app Zotion)

1. Cliente → `POST /saveTransactions` (JSON da transação).
2. Servidor carrega o "antes" dos registros envolvidos, aplica as ops no "depois", valida permissões/consistência e commit.
3. Resposta HTTP de sucesso libera a próxima transação da fila.
4. Em background: snapshots de version history, indexação para busca e **notificação ao MessageStore** (serviço real-time).

## 3. Tempo real

- Cada cliente mantém **WebSocket de longa duração** no MessageStore e se **assina por registro** (bloco, página, etc.).
- Ao receber notificação de nova versão, o cliente compara com a versão local e, se divergente, chama `syncRecordValues` com a lista de registros desatualizados e re-renderiza. Ou seja: **notificação por versão + re-fetch**, não diff completo na wire.
- Leitura de página: `loadPageChunk` desce a árvore de `content` a partir do bloco raiz e traz os blocos + dependências.

## 4. Conflito: de LWW para CRDT

- **Até 2025**: *last-write-wins* por registro de bloco. Edições concorrentes no **mesmo** bloco podiam perder conteúdo.
- **Desde julho/2025** (anunciado em 09/2026): **CRDT** para edição de rich text — uma *Replicated Growable Array* (RGA):
  - Cada "text item" tem ID = **session ID + relógio de Lamport** (ex.: `E@18`); inserção referencia um "origin".
  - Exclusão vira **tombstone** (item mantido) para operações em voo/offline.
  - Formatações (bold, link, mention) por operações no estilo **Peritext**, com âncoras antes/depois de item e anotações *extendable* (bold) vs *não-extendable* (link).
  - **Text slices / text instance / search labels** (`L`/`R` por split) resolvem split de bloco concorrente: o texto mantém instância estável mesmo ao ser movido entre blocos.
- CRDT cobre **texto dentro de blocos**; a estrutura de blocos (ordem, criação) continua no modelo de transações + versões.

## 5. BroadcastChannel vs WebSocket

| Aspecto | BroadcastChannel | WebSocket (padrão Notion) |
|---|---|---|
| Escopo | Abas do **mesmo navegador + mesma origem** | Clientes em **qualquer máquina** |
| Servidor | Não precisa | Mensageria própria (MessageStore) |
| Garantia | Entrega best-effort entre abas vivas; quem abre depois **não** recebe histórico | Persistido no server-side; assinar = receber estado atual via re-fetch |
| Uso no Notion | (usam IPC/SQLite no desktop; na web, storage events são viáveis p/ o mesmo caso) | É o transport de colaboração |

BroadcastChannel resolve **coerência entre abas locais** — exatamente o problema do item #1a. Não resolve colaboração entre dispositivos, que exigiria WebSocket + servidor (fora de escopo de um app estático).

## 6. Viabilidade sem backend (Zotion)

- **Simples e viável**: IDB como source of truth + `BroadcastChannel` por workspace: aba que salva posta `{ tipo: "page-updated", workspaceId, pageId, ts }`; abas que recebem recarregam do IDB. Conflito real = duas abas editando a **mesma página** com saves interleaved → last-write-wins por página (mesmo modelo que o Notion usava por bloco antes do CRDT).
- **Melhoria incremental (fase 2)**: merge por página — só sobrescrever a página notificada, não a library inteira — evita que um save de página A pise em página B editada na outra aba.
- **Não viável sem backend**: colaboração entre dispositivos/offline multi-máquina (exigiria MessageStore + CRDT, infra que o app estático não tem). Documentar como limite conhecido.

## Fontes

- Notion (2021) — "The data model behind Notion's flexibility" (Jake Teton-Landis): notion.com/blog/data-model-behind-notion
- Notion (2026) — "How Notion handles concurrent editing with CRDTs": notion.com/blog/how-notion-handles-concurrent-editing-with-crdts
- Yuexun Jiang (2021) — "How the Notion Editor Works" (RE do cliente web): yuexunj.com/how-the-notion-editor-works
- BestHub (2021) — "Understanding Notion's Block-Based Editor Architecture and Operations" (ops `set/update/listBefore/listAfter/listRemove`): besthub.dev
