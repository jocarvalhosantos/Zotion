# Importar .zip exportado pelo Notion (#11)

> Sprint 3, Grupo 2. Data: 2026-12-06.
> Fluxo: **Configurações → Importar** (ou o mesmo input de importação) → selecionar o `.zip` que o Notion gera em *Export → Download*.

## Como funciona

- O `.zip` é aberto **100% no navegador** com a lib `fflate` (sem upload, sem servidor).
- Cada arquivo de texto (`.md`, `.markdown`, `.txt`) vira uma **página nova** via `markdownToPage` (o mesmo parser do import de `.md`), preservando títulos, listas, todos, citações, código e parágrafos.
- Imagens referenciadas por linha própria (`![alt](/assets/foo.png)`) são localizadas dentro do próprio `.zip`, embutidas como **data URL** e o bloco vira um bloco de imagem de verdade.
- O arquivo de instruções do Notion (`Notion-Export-Instructions.*`) e arquivos que não sejam texto/imagem são ignorados (o toast informa a contagem).

## Perdas esperadas (documentadas)

| Item do export do Notion | O que acontece no Zotion |
|---|---|
| **Databases** | O export do Notion grava databases como **tabelas markdown** dentro do `.md`. Elas chegam como **tabela de texto** na página (não viram base de dados Zotion com propriedades/views). |
| **Synced blocks** | **Ignorados**. O export grava o conteúdo sincronizado apenas na primeira ocorrência; os "synced block placeholders" viram texto simples ou são perdidos. |
| **Imagens grandes** | Imagens são embutidas como data URL **no registro da página, que fica no IndexedDB** deste navegador (não há servidor de assets). Limite prático: 20 MB por imagem (acima disso o arquivo é ignorado). Workspaces com muitas imagens grandes podem encher o limite de armazenamento do navegador — o indicador "Salvo neste navegador" avisa. |
| Imagens inline no meio de um parágrafo | Ficam como texto (só imagens em linha/bloco próprios são embutidas). |
| Estrutura de pastas do export | A hierarquia de pastas do zip não é preservada; cada `.md` vira página de nível raiz do workspace ativo (o nome do arquivo vira o título). |
| Áudio/vídeo/anexos binários | Não embutidos (fora do escopo da fase 1). |

## Referências de código

- Parser do zip: `src/notionZipImport.ts` (`importNotionZip`).
- Entrada: `src/App.tsx` → `importWorkspace` (branch `.zip`) + `<input accept=".zip, …">`.
- Conversão markdown→página: `src/templates.ts` → `markdownToPage`.
