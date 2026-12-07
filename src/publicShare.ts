import { pageToHtml } from "./publicSnapshot";
import { deletePublicSnapshot, listPublicSnapshots, readPublicSnapshotJson, writePublicSnapshotJson } from "./libraryStore";
import type { Page } from "./model";

/**
 * C2: página pública por snapshot.
 *
 * O conteúdo da página é congelado em HTML autocontido (pageToHtml) e gravado
 * no IndexedDB com a chave `public:<token>`. A rota `#/public/<token>` renderiza
 * o snapshot sem a interface do app. Veja docs/adr-url-publica-local.md.
 */

export interface PublicSnapshot {
  token: string;
  title: string;
  html: string;
  pageId: string;
  workspaceId: string;
  publishedAt: string;
}

/** Token aleatório de 32 hex (16 bytes) — no mesmo formato do ID de página na URL do Notion. */
export function generatePublicToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function publicUrlFor(token: string): string {
  return `${window.location.origin}${window.location.pathname}#/public/${token}`;
}

export async function publishPageSnapshot(page: Page, allPages: Page[], workspaceId: string): Promise<{ token: string; url: string }> {
  const token = generatePublicToken();
  const snapshot: Omit<PublicSnapshot, "token"> = {
    title: page.title || "Sem título",
    html: pageToHtml(page, allPages),
    pageId: page.id,
    workspaceId,
    publishedAt: new Date().toISOString(),
  };
  await writePublicSnapshotJson(token, JSON.stringify(snapshot));
  return { token, url: publicUrlFor(token) };
}

export async function readPublicSnapshot(token: string): Promise<PublicSnapshot | null> {
  const json = await readPublicSnapshotJson(token);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<PublicSnapshot>;
    if (typeof parsed.html !== "string" || !parsed.html) return null;
    return {
      token,
      title: typeof parsed.title === "string" ? parsed.title : "Sem título",
      html: parsed.html,
      pageId: typeof parsed.pageId === "string" ? parsed.pageId : "",
      workspaceId: typeof parsed.workspaceId === "string" ? parsed.workspaceId : "",
      publishedAt: typeof parsed.publishedAt === "string" ? parsed.publishedAt : "",
    };
  } catch {
    return null;
  }
}

export async function revokePublicPage(token: string): Promise<void> {
  await deletePublicSnapshot(token);
}

export interface PublicPageSummary {
  token: string;
  title: string;
  pageId: string;
  publishedAt: string;
}

export async function listPublicPages(): Promise<PublicPageSummary[]> {
  const records = await listPublicSnapshots();
  const summaries: PublicPageSummary[] = [];
  for (const { token, json } of records) {
    try {
      const parsed = JSON.parse(json) as Partial<PublicPageSummary>;
      summaries.push({
        token,
        title: typeof parsed.title === "string" ? parsed.title : "Sem título",
        pageId: typeof parsed.pageId === "string" ? parsed.pageId : "",
        publishedAt: typeof parsed.publishedAt === "string" ? parsed.publishedAt : "",
      });
    } catch {
      // Registro corrompido: ignora (o token continua valendo até ser limpo manualmente).
    }
  }
  return summaries.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}
