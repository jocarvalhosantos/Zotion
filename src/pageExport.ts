import { formatFormulaValue } from "./formulas";
import { BUILTIN_DATABASE_PROPERTIES, evaluateFormula, evaluateRollup, formatDateTime, getRowValue, propertyValueText } from "./database";
import type { ContentBlock, DatabaseProperty, DatabaseRow, Page } from "./model";

function inline(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/([`*_{}[\]<>])/g, "\\$1");
}

function tableCell(value: string): string {
  return inline(value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function quote(value: string): string {
  return value.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
}

function destination(value: string): string {
  return value.replace(/[\s<>()[\]\\]/g, (character) => encodeURIComponent(character));
}

function fencedCode(value: string): string {
  const sequences = value.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(3, ...sequences.map((sequence) => sequence.length + 1)));
  return `${fence}\n${value}\n${fence}`;
}

function blockToMarkdown(block: ContentBlock, number: number): string {
  switch (block.type) {
    case "heading1": return `# ${inline(block.text)}`;
    case "heading2": return `## ${inline(block.text)}`;
    case "heading3": return `### ${inline(block.text)}`;
    case "bulleted": return `- ${block.text.replace(/\n/g, "\n  ")}`;
    case "numbered": return `${number}. ${block.text.replace(/\n/g, "\n   ")}`;
    case "todo": return `- [${block.checked ? "x" : " "}] ${block.text.replace(/\n/g, "\n  ")}`;
    case "quote": return quote(block.text);
    case "callout": return quote(`${block.calloutIcon ?? "💡"} ${block.text}`);
    case "toc": return "";
    case "code": return block.language && block.language !== "plaintext" ? `\`\`\`${block.language}\n${block.text}\n\`\`\`` : fencedCode(block.text);
    case "divider": return "---";
    case "toggle": {
      // B1: toggle com filhos reais — cada filho vira uma linha citada abaixo do título.
      const childLines = (block.children ?? []).map((child) => `> ${inline(child.text).replace(/\n/g, "\n> ")}`).filter((line) => line !== "> ");
      return `**${inline(block.text || "Detalhes")}**${childLines.length ? `\n\n${childLines.join("\n")}` : ""}`;
    }
    case "equation": return block.equation?.trim() ? `$$\n${block.equation}\n$$` : "";
    case "embed": return block.url?.trim() ? `[${inline(block.text || block.url)}](${destination(block.url.trim())})` : inline(block.text);
    case "table": {
      const source = (block.tableMarkdown ?? block.text ?? "").trim();
      return source || "";
    }
    case "image": {
      const source = block.imageData || block.url;
      const caption = block.caption || block.text || "Imagem";
      return source ? `![${inline(caption)}](${destination(source)})${block.caption ? `\n\n_${inline(block.caption)}_` : ""}` : `[Imagem: ${inline(caption)}]`;
    }
    case "bookmark": return block.url ? `[${inline(block.text || block.url)}](${destination(block.url)})${block.caption ? `\n\n${inline(block.caption)}` : ""}` : inline(block.text);
    case "pageLink": return `📄 **${inline(block.text || "Página vinculada")}**${block.targetPageId ? ` — referência local: \`${block.targetPageId.replace(/`/g, "")}\`` : ""}`;
    case "meeting": {
      const meeting = block.meeting;
      const parts = [`## ${inline(block.text || "Reunião")}`];
      if (meeting?.participants) parts.push(`### Participantes\n\n${meeting.participants}`);
      if (meeting?.agenda) parts.push(`### Pauta\n\n${meeting.agenda}`);
      if (meeting?.transcript) parts.push(`### Transcrição\n\n${meeting.transcript}`);
      if (meeting?.summary) parts.push(`### Resumo\n\n${meeting.summary}`);
      if (meeting?.actionItems?.length) parts.push(`### Ações\n\n${meeting.actionItems.map((action) => `- [${action.done ? "x" : " "}] ${action.text.replace(/\n/g, "\n  ")}${action.owner ? ` — ${inline(action.owner)}` : ""}`).join("\n")}`);
      parts.push("_Os áudios da reunião são armazenados separadamente no navegador e não fazem parte deste arquivo._");
      return parts.join("\n\n");
    }
    default: return block.text;
  }
}

function databaseMarkdown(page: Page, allPages: Page[]): string {
  const properties = [...BUILTIN_DATABASE_PROPERTIES, ...(page.databaseProperties ?? []).filter((property) => !BUILTIN_DATABASE_PROPERTIES.some((builtin) => builtin.id === property.id))];
  const displayValue = (row: DatabaseRow, property: DatabaseProperty): string => {
    if (property.type === "Formula") {
      const result = evaluateFormula(row, property, properties, allPages);
      return "error" in result ? `Erro: ${result.error}` : formatFormulaValue(result.value);
    }
    if (property.type === "Rollup") return evaluateRollup(row, property, properties, allPages) || "(cálculo na base vinculada)";
    if (property.id === "status") return ({ "Not started": "Não iniciada", "In progress": "Em andamento", Done: "Concluída" })[row.status];
    if (property.id === "priority") return ({ Low: "Baixa", Medium: "Média", High: "Alta" })[row.priority];
    if (property.type === "Created" || property.type === "LastEdited") {
      const automatic = getRowValue(row, property);
      return formatDateTime(typeof automatic === "string" ? automatic : undefined);
    }
    return propertyValueText(getRowValue(row, property), property.type);
  };
  const rows = (page.rows ?? []).map((row) => `| ${properties.map((property) => tableCell(displayValue(row, property))).join(" | ")} |`);
  const parts = [`| ${properties.map((property) => tableCell(property.name)).join(" | ")} |\n| ${properties.map(() => "---").join(" | ")} |${rows.length ? `\n${rows.join("\n")}` : ""}`];
  const configurations = (page.databaseProperties ?? []).filter((property) => ["Formula", "Relation", "Rollup"].includes(property.type));
  if (configurations.length) {
    parts.push(`### Configuração das propriedades\n\n${configurations.map((property) => {
      if (property.type === "Formula") return `- **${inline(property.name)}**: fórmula\n\n  ${fencedCode(property.formulaExpression ?? "").replace(/\n/g, "\n  ")}`;
      if (property.type === "Relation") return `- **${inline(property.name)}**: relação com a base \`${property.relationDatabaseId ?? "não definida"}\`. As células preservam os identificadores vinculados.`;
      return `- **${inline(property.name)}**: rollup ${inline(property.rollupFunction ?? "Count all")}, relação \`${property.rollupRelationPropertyId ?? ""}\`, propriedade \`${property.rollupTargetPropertyId ?? ""}\`. O cálculo precisa da base vinculada.`;
    }).join("\n")}`);
  }
  return parts.join("\n\n");
}

export function pageToMarkdown(page: Page, allPages: Page[] = []): string {
  const parts = [`# ${inline(page.title || "Sem título")}`];
  let number = 0;
  for (const block of page.blocks) {
    number = block.type === "numbered" ? number + 1 : 0;
    parts.push(blockToMarkdown(block, number));
  }
  if (page.kind === "database") parts.push(databaseMarkdown(page, allPages));
  if (page.comments?.length) {
    parts.push(`## Comentários locais\n\n${page.comments.map((comment) => `- **${inline(comment.author)}** · ${comment.createdAt}${comment.resolved ? " · Resolvido" : ""}${comment.parentId ? " · Resposta" : ""}\n\n${quote(comment.text)}`).join("\n\n")}`);
  }
  return `${parts.filter((part) => part.trim()).join("\n\n")}\n`;
}

export function exportPageMarkdown(page: Page, allPages: Page[] = []): void {
  const text = pageToMarkdown(page, allPages);
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const safeTitle = [...(page.title || "pagina")]
    .map((character) => character.charCodeAt(0) < 32 ? "-" : character).join("")
    .replace(/[<>:"/\\|?*]/g, "-").slice(0, 120).trim();
  anchor.download = (safeTitle || "pagina") + ".md";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
