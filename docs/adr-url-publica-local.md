# ADR: URL pública de página por snapshot local (`#/public/<token>`)

> Roadmap v2, Onda C (C2). Data: 2026-12-07. Autor: DEV (squad Hitss AI).
> Status: aceita e implementada.

## Contexto

O Notion oferece "Publicar na web": uma URL pública que serve o conteúdo da página sem a interface do app. O Zotion é **local-first** — todo o conteúdo vive no IndexedDB do navegador (`zotion-library-v1`), sem backend, sem conta e sem sincronização entre dispositivos (ver `docs/engenharia-reversa.md`). Não há, portanto, um servidor que possa "servir" uma página para qualquer visitante.

Mesmo assim, há dois usos concretos para uma URL de página:

1. Abrir a página congelada em uma aba separada, sem a interface (apresentar, imprimir, embutir em um e-mail).
2. Compartilhar o link dentro do mesmo navegador/perfil (padrão já usado pelo botão "Copiar link local", `#workspace=…&page=…`).

A restrição que isso impõe: **o "público" do link é o próprio navegador** — igual ao link local, mas com a diferença de não exigir que a página ainda exista no workspace (o conteúdo é congelado) e de não expor o restante do workspace (barra lateral, buscas, outras páginas).

## Decisão

Publicar uma página cria um **snapshot HTML congelado** da página (o mesmo `pageToHtml` do botão "Publicar como página estática", em `src/publicSnapshot.ts`) e grava o snapshot no IndexedDB sob a chave `public:<token>` (mesma store `library`, mesmo padrão de prefixo de chave usado pelo undo `undo:` do B2).

- **Token**: 32 hex (16 bytes de `crypto.getRandomValues`), no mesmo formato do ID de página na URL do Notion (RE 3: 32 hex sem hífens). Aleatório e não adivinhável.
- **Rota**: `#/public/<token>` no hash. Ao abrir, o `App` lê o snapshot e renderiza **apenas** a página: uma barra fina (título, data do snapshot, "Copiar link", "Sair") e o HTML em um `<iframe srcDoc>` isolado. Se o token não existir ou for revogado, mostra tela de erro com botão "Abrir o Zotion".
- **Snapshot**: `{ token, title, html, pageId, workspaceId, publishedAt }` em JSON. Congelado no momento da publicação — editar a página depois **não** atualiza o link; publica-se de novo para gerar um token novo.
- **Gerenciamento**: Configurações → Dados e backup → "Páginas públicas" lista os snapshots publicados, com "Copiar link" e "Revogar" (exclui o registro; o link para de funcionar).
- **Reaproveitamento**: `pageToHtml` já era autocontido (CSS inline, sem JavaScript, DOMPurify no rich text, KaTeX inline), então o snapshot público não adiciona superfície de ataque nova.

Arquivos: `src/publicShare.ts` (API pública), `src/libraryStore.ts` (registro `public:`), `src/App.tsx` (rota + menu), `src/WorkspacePanels.tsx` (gestão), `src/publicShare.test.ts`, CSS em `src/App.css`.

## Consequências

**Positivas**

- Zero backend: funciona offline, sem conta, sem custo de infraestrutura.
- Snapshot congelado = a página pública nunca "quebra" por edição/exclusão/arquivamento da página de origem.
- O iframe isola o snapshot do CSS/estado do app; o HTML não carrega script (mesma sanitização do export).
- Revogável e auditável (lista em Configurações).

**Negativas / limitações aceitas**

- O link só abre **no mesmo navegador/perfil** que publicou (IndexedDB é local). Em outro dispositivo ou visitante anônimo o link mostra "Página pública não encontrada". A mensagem de erro e a ADR deixam isso explícito.
- Conteúdo congelado: quem espera atualização automática deve republicar.
- Cada publicação cria um token novo (sem deduplicação por página): publica muito e revogue em Configurações.

## Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| Servir a página num backend (como o Notion) | Exigiria API de escrita + CDN + controle de permissão — fora do escopo local-first do produto. |
| Data URI no hash (`#data:text/html,…`) | Hash não suporta esse tamanho (imagens base64) e vaza o conteúdo inteiro na URL. |
| Blob URL (`URL.createObjectURL`) | Não é compartilhável: existe só na aba que o criou e morre ao fechar. |
| New object store `publicPages` (bump de versão do banco) | O padrão de prefixo de chave na store `library` já existe (B2, `undo:`); evita migration e mantém um único ponto de acesso IDB. |

## Perguntas em aberto

- Publicação multi-dispositivo (upload do snapshot para um CDN com revogação) — candidata a roadmap futuro, exige backend.
- Expiração automática de snapshot (ex.: 30 dias) — hoje a limpeza é manual via "Revogar".
