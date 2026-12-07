import katex from "katex";
import katexCss from "katex/dist/katex.min.css?inline";
import DOMPurify from "dompurify";
import { formatFormulaValue } from "./formulas";
import { BUILTIN_DATABASE_PROPERTIES, evaluateFormula, evaluateRollup, formatDateTime, getRowValue, propertyValueText } from "./database";
import type { ContentBlock, DatabaseProperty, DatabaseRow, Page } from "./model";

/** Snapshot HTML autocontido de uma página: inline CSS, sem JavaScript. */

const ALLOWED_INLINE_TAGS = ["a", "b", "br", "code", "del", "em", "i", "p", "s", "span", "strong", "u"];
const ALLOWED_INLINE_ATTRS = ["href", "rel", "target"];

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sanitizeHtml(html: string): string {
  if (typeof DOMPurify.sanitize !== "function" || !DOMPurify.isSupported) return html;
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: ALLOWED_INLINE_TAGS, ALLOWED_ATTR: ALLOWED_INLINE_ATTRS, FORBID_TAGS: ["script", "style", "iframe", "object", "embed"] });
}

function inlineContent(block: ContentBlock): string {
  if (block.rich && block.rich.includes("<")) return sanitizeHtml(block.rich);
  return escapeHtml(block.text).replace(/\r?\n/g, "<br>");
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? escapeHtml(trimmed) : "";
}

function parseMarkdownTable(source: string): string {
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith("|"));
  if (lines.length < 2) return "";
  const cells = (line: string): string[] => line.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
  const [headLine, ...rest] = lines;
  const head = cells(headLine);
  const body = rest.filter((line) => !/^\|?\s*:?-{2,}/.test(line.replace(/\|/g, "-"))).map(cells);
  if (!body.length) return "";
  const headHtml = head.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("");
  const bodyHtml = body.map((row) => `<tr>${head.map((_, index) => `<td>${escapeHtml(row[index] ?? "").replace(/\r?\n/g, "<br>")}</td>`).join("")}</tr>`).join("");
  return `<table class="zotion-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
}

function linkCard(url: string, label: string): string {
  const href = safeHref(url);
  if (!href) return `<p>${escapeHtml(label || url)}</p>`;
  return `<div class="zotion-link-card"><a href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(label || url)}</a><span>${escapeHtml(url)}</span></div>`;
}

function meetingHtml(block: ContentBlock): string {
  const meeting = block.meeting;
  const parts = [`<h3>${escapeHtml(block.text || "Reunião")}</h3>`];
  if (meeting?.participants) parts.push(`<p><strong>Participantes:</strong> ${escapeHtml(meeting.participants)}</p>`);
  if (meeting?.agenda) parts.push(`<p><strong>Pauta:</strong><br>${escapeHtml(meeting.agenda).replace(/\r?\n/g, "<br>")}</p>`);
  if (meeting?.summary) parts.push(`<p><strong>Resumo:</strong><br>${escapeHtml(meeting.summary).replace(/\r?\n/g, "<br>")}</p>`);
  if (meeting?.transcript) parts.push(`<pre>${escapeHtml(meeting.transcript)}</pre>`);
  if (meeting?.actionItems?.length) parts.push(`<ul class="zotion-list zotion-todo">${meeting.actionItems.map((action) => `<li class="${action.done ? "done" : ""}">${escapeHtml(action.text)}${action.owner ? ` — ${escapeHtml(action.owner)}` : ""}</li>`).join("")}</ul>`);
  parts.push(`<p class="zotion-muted">Os áudios da reunião ficam no navegador e não fazem parte deste arquivo.</p>`);
  return `<section class="zotion-meeting">${parts.join("")}</section>`;
}

function equationHtml(equation: string): { html: string; usedKatex: boolean } {
  const source = equation.trim();
  if (!source) return { html: `<div class="zotion-muted">Equação vazia.</div>`, usedKatex: false };
  try {
    return { html: `<div class="zotion-equation">${katex.renderToString(source, { displayMode: true, throwOnError: false })}</div>`, usedKatex: true };
  } catch {
    return { html: `<div class="zotion-equation zotion-equation-raw"><code>${escapeHtml(source)}</code></div>`, usedKatex: false };
  }
}

function blockToHtml(block: ContentBlock, usedKatex: { value: boolean }): string {
  switch (block.type) {
    case "heading1": return `<h1>${inlineContent(block)}</h1>`;
    case "heading2": return `<h2>${inlineContent(block)}</h2>`;
    case "heading3": return `<h3>${inlineContent(block)}</h3>`;
    case "paragraph": return `<p>${inlineContent(block) || "&nbsp;"}</p>`;
    case "quote": return `<blockquote>${inlineContent(block)}</blockquote>`;
    case "callout": return `<div class="zotion-callout"><span class="zotion-callout-icon">${escapeHtml(block.calloutIcon ?? "💡")}</span><div>${inlineContent(block)}</div></div>`;
    case "divider": return `<hr>`;
    case "code": return `<pre class="zotion-code"${block.language ? ` data-language="${escapeHtml(block.language)}"` : ""}><code>${escapeHtml(block.text)}</code></pre>`;
    case "toc": return "";
    case "toggle": {
      // B1: toggle com filhos reais — cada filho vira um parágrafo dentro do <details>.
      const childrenHtml = (block.children ?? []).map((child) => `<p>${inlineContent(child) || "&nbsp;"}</p>`).join("");
      return `<details class="zotion-toggle"${block.collapsed ? "" : " open"}><summary>${inlineContent(block)}</summary>${childrenHtml ? `<div>${childrenHtml}</div>` : ""}</details>`;
    }
    case "equation": {
      const result = equationHtml(block.equation ?? "");
      usedKatex.value = usedKatex.value || result.usedKatex;
      return result.html;
    }
    case "embed": return block.url?.trim() ? linkCard(block.url, block.text) : (block.text ? `<p>${escapeHtml(block.text)}</p>` : "");
    case "table": {
      const html = parseMarkdownTable(block.tableMarkdown ?? block.text ?? "");
      return html || (block.text ? `<p>${escapeHtml(block.text)}</p>` : "");
    }
    case "image": {
      const source = block.imageData || block.url;
      if (!source) return `[Imagem: ${escapeHtml(block.text || "sem nome")}]`;
      return `<figure class="zotion-image"><img src="${source.startsWith("data:") ? source : safeHref(source)}" alt="${escapeHtml(block.caption || block.text || "Imagem")}" loading="lazy">${block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ""}</figure>`;
    }
    case "bookmark": return block.url ? linkCard(block.url, block.text || block.caption || block.url) + (block.caption ? `<p class="zotion-muted">${escapeHtml(block.caption)}</p>` : "") : (block.text ? `<p>${escapeHtml(block.text)}</p>` : "");
    case "pageLink": return `<div class="zotion-pagelink">📄 ${escapeHtml(block.text || "Página vinculada")}</div>`;
    case "meeting": return meetingHtml(block);
    default: return "";
  }
}

function listItemHtml(block: ContentBlock): string {
  const content = inlineContent(block);
  if (block.type === "todo") return `<li class="${block.checked ? "done" : ""}">${content}</li>`;
  return `<li>${content}</li>`;
}

const LIST_TYPES = new Set(["bulleted", "numbered", "todo"]);

function databaseHtml(page: Page, allPages: Page[]): string {
  const properties: DatabaseProperty[] = [...BUILTIN_DATABASE_PROPERTIES, ...(page.databaseProperties ?? []).filter((property) => !BUILTIN_DATABASE_PROPERTIES.some((builtin) => builtin.id === property.id))];
  const displayValue = (row: DatabaseRow, property: DatabaseProperty): string => {
    if (property.type === "Formula") {
      const result = evaluateFormula(row, property, properties, allPages);
      return "error" in result ? `Erro: ${result.error}` : formatFormulaValue(result.value);
    }
    if (property.type === "Rollup") return evaluateRollup(row, property, properties, allPages) || "(cálculo na base vinculada)";
    if (property.id === "status") return ({ "Not started": "Não iniciada", "In progress": "Em andamento", Done: "Concluída" })[row.status] ?? "";
    if (property.id === "priority") return ({ Low: "Baixa", Medium: "Média", High: "Alta" })[row.priority] ?? "";
    if (property.type === "Created" || property.type === "LastEdited") {
      const automatic = getRowValue(row, property);
      return formatDateTime(typeof automatic === "string" ? automatic : undefined);
    }
    return propertyValueText(getRowValue(row, property), property.type);
  };
  const rows = page.rows ?? [];
  const head = properties.map((property) => `<th>${escapeHtml(property.name)}</th>`).join("");
  const body = rows.map((row) => `<tr>${properties.map((property) => `<td>${escapeHtml(displayValue(row, property)).replace(/\r?\n/g, "<br>")}</td>`).join("")}</tr>`).join("");
  return `<h2>Base de dados</h2>${rows.length ? `<table class="zotion-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>` : `<p class="zotion-muted">Esta base ainda não tem linhas.</p>`}`;
}

const SNAPSHOT_CSS = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#fff;color:#37352f;font-family:ui-sans-serif,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6}.zotion-page{max-width:760px;margin:0 auto;padding:48px 24px 96px}.zotion-page-icon{font-size:44px;line-height:1}h1.zotion-page-title{font-size:2em;margin:10px 0 4px;line-height:1.25}.zotion-page-meta{color:#9b9a97;font-size:13px;margin:0 0 32px}h1{font-size:1.6em;margin:1.2em 0 .5em;line-height:1.3}h2{font-size:1.3em;margin:1.1em 0 .4em}h3{font-size:1.1em;margin:1em 0 .35em}p{margin:.45em 0}.zotion-list{margin:.4em 0;padding-left:1.5em}.zotion-todo{padding-left:0}.zotion-todo li{list-style:none;margin-left:1.5em}.zotion-todo li::before{content:"\\2610";margin-right:.55em}.zotion-todo li.done::before{content:"\\2611";color:#0082fc}li{margin:.15em 0}blockquote{margin:.8em 0;padding:.35em .9em;border-left:3px solid #37352f;background:#fbfbfa;color:#5f5e5b}.zotion-callout{display:flex;gap:.7em;padding:10px 14px;border-radius:6px;background:#f7f6f3;margin:.7em 0}.zotion-callout-icon{font-size:18px;line-height:1.5}code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#f1f1ef;padding:1px 5px;border-radius:4px;font-size:.9em}pre.zotion-code{background:#f7f6f3;border-radius:6px;padding:14px 16px;overflow-x:auto;font-size:14px;line-height:1.5}pre.zotion-code code{background:none;padding:0}pre{white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}hr{border:none;border-top:1px solid #e9e9e7;margin:1.5em 0}details.zotion-toggle{border:1px solid #e9e9e7;border-radius:6px;padding:6px 12px;margin:.6em 0}details.zotion-toggle summary{font-weight:600;cursor:default}.zotion-equation{overflow-x:auto;padding:8px 0}.zotion-equation-raw code{white-space:pre-wrap;background:none;font-size:1em}table.zotion-table{border-collapse:collapse;margin:.8em 0;width:100%;font-size:14.5px}table.zotion-table th,table.zotion-table td{border:1px solid #e9e9e7;padding:6px 10px;text-align:left;vertical-align:top}table.zotion-table th{background:#fbfbfa}figure.zotion-image{margin:1em 0}figure.zotion-image img{max-width:100%;border-radius:6px;display:block}figcaption{color:#9b9a97;font-size:13px;margin-top:6px}.zotion-link-card{border:1px solid #e9e9e7;border-radius:8px;padding:12px 16px;margin:.8em 0}.zotion-link-card a{color:#0082fc;text-decoration:none;font-weight:600}.zotion-link-card a:hover{text-decoration:underline}.zotion-link-card span{display:block;color:#9b9a97;font-size:13px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.zotion-pagelink{border-left:3px solid #e9e9e7;padding-left:10px;color:#5f5e5b}.zotion-meeting{border-top:1px solid #e9e9e7;margin-top:2em;padding-top:1em}.zotion-meeting pre{background:#f7f6f3;padding:12px;border-radius:6px;font-size:14px}.zotion-muted{color:#9b9a97;font-size:14px}.zotion-comments{margin-top:2.5em;border-top:1px solid #e9e9e7;padding-top:1em}.zotion-comments blockquote{margin:.5em 0}.zotion-footer{margin-top:3em;border-top:1px solid #e9e9e7;padding-top:.8em;color:#9b9a97;font-size:13px}@media print{body{font-size:12px}.zotion-page{padding:0;max-width:none}}`;

export function pageToHtml(page: Page, allPages: Page[] = []): string {
  const parts: string[] = [];
  const usedKatex = { value: false };
  let listType: "bulleted" | "numbered" | "todo" | null = null;
  const listItems: ContentBlock[] = [];
  const flushList = () => {
    if (!listType || !listItems.length) return;
    const tag = listType === "numbered" ? "ol" : "ul";
    parts.push(`<${tag} class="zotion-list zotion-${listType}">${listItems.map(listItemHtml).join("")}</${tag}>`);
    listType = null;
    listItems.length = 0;
  };
  for (const block of page.blocks) {
    if (LIST_TYPES.has(block.type)) {
      const type = block.type as "bulleted" | "numbered" | "todo";
      if (listType === type) listItems.push(block);
      else { flushList(); listType = type; listItems.push(block); }
      continue;
    }
    flushList();
    parts.push(blockToHtml(block, usedKatex));
  }
  flushList();

  const body = [
    `<div class="zotion-page-icon">${escapeHtml(page.icon || "")}</div>`,
    `<h1 class="zotion-page-title">${escapeHtml(page.title || "Sem título")}</h1>`,
    `<p class="zotion-page-meta">Snapshot estático gerado por Zotion em ${escapeHtml(new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }))} · sem JavaScript, pronto para salvar e distribuir</p>`,
    ...parts.filter((part) => part.trim()),
    page.kind === "database" ? databaseHtml(page, allPages) : "",
    (page.comments?.length)
      ? `<section class="zotion-comments"><h2>Comentários locais</h2>${page.comments.map((comment) => `<blockquote>${escapeHtml(comment.author)} · ${escapeHtml(comment.createdAt)}${comment.resolved ? " · Resolvido" : ""}${comment.parentId ? " · Resposta" : ""}<br>${escapeHtml(comment.text).replace(/\r?\n/g, "<br>")}</blockquote>`).join("")}</section>`
      : "",
    `<footer class="zotion-footer">Gerado a partir da página "${escapeHtml(page.title || "Sem título")}" no Zotion.</footer>`,
  ].filter((part) => part.trim());

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title || "Sem título")} — Zotion</title>
<style>${SNAPSHOT_CSS}${usedKatex.value ? `\n/* KaTeX */\n${katexCss}` : ""}</style>
</head>
<body>
<article class="zotion-page">
${body.join("\n")}
</article>
</body>
</html>
`;
}

export function exportPageSnapshot(page: Page, allPages: Page[] = []): void {
  const text = pageToHtml(page, allPages);
  const blob = new Blob([text], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const safeTitle = [...(page.title || "pagina")]
    .map((character) => character.charCodeAt(0) < 32 ? "-" : character).join("")
    .replace(/[<>:"/\\|?*]/g, "-").slice(0, 120).trim();
  anchor.download = (safeTitle || "pagina") + ".html";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
