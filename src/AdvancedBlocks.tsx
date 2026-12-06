import hljs from "highlight.js/lib/core";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import bash from "highlight.js/lib/languages/bash";
import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { ContentBlock } from "./model";

hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("go", go);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("php", php);
hljs.registerLanguage("python", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("bash", bash);

interface ExtensionBlockProps {
  block: ContentBlock;
  onChange: (update: Partial<ContentBlock>) => void;
  onInsertAfter: () => void;
}

function AddBelow({ onInsertAfter }: Pick<ExtensionBlockProps, "onInsertAfter">) {
  return <button type="button" className="editor-extension-add" onClick={onInsertAfter}>Adicionar bloco abaixo</button>;
}

function insertOnShortcut(event: KeyboardEvent<HTMLElement>, onInsertAfter: () => void) {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    onInsertAfter();
  }
}

// ---------------------------------------------------------------------------
// Código (highlight.js)

export const CODE_LANGUAGES: Array<{ id: string; label: string }> = [
  { id: "plaintext", label: "Texto puro" },
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "bash", label: "Bash / Shell" },
  { id: "json", label: "JSON" },
  { id: "css", label: "CSS" },
  { id: "xml", label: "HTML / XML" },
  { id: "sql", label: "SQL" },
  { id: "markdown", label: "Markdown" },
  { id: "yaml", label: "YAML" },
  { id: "java", label: "Java" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "php", label: "PHP" },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++" },
];

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function highlightCode(text: string, language: string | undefined): string {
  const id = language && hljs.getLanguage(language) ? language : null;
  if (!id) return escapeHtml(text);
  try {
    return hljs.highlight(text, { language: id, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(text);
  }
}

/** Bloco de código com seletor de linguagem e realce sintático (textarea transparente sobre o HTML realçado). */
export function CodeBlock({ block, onChange, onInsertAfter }: ExtensionBlockProps) {
  const language = block.language ?? "plaintext";
  const highlighted = useMemo(() => highlightCode(block.text, language), [block.text, language]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const lineCount = Math.max(3, block.text.split("\n").length + 1);

  const syncScroll = () => {
    if (textareaRef.current && preRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  return (
    <div className="editor-extension-block editor-code-block" onKeyDown={(event) => insertOnShortcut(event, onInsertAfter)}>
      <div className="editor-code-header">
        <span className="editor-code-dots" aria-hidden="true"><i /><i /><i /></span>
        <label className="editor-code-language-label" htmlFor={`code-lang-${block.id}`}>Linguagem</label>
        <select id={`code-lang-${block.id}`} className="editor-code-language" value={language} onChange={(event) => onChange({ language: event.target.value })} aria-label="Linguagem do código">
          {CODE_LANGUAGES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </div>
      <div className="editor-code-overlay">
        <pre ref={preRef} aria-hidden="true" className="editor-code-highlight"><code dangerouslySetInnerHTML={{ __html: highlighted + "\n" }} /></pre>
        <textarea
          ref={textareaRef}
          data-block-id={block.id}
          className="editor-code-input"
          aria-label="Código"
          spellCheck={false}
          rows={lineCount}
          placeholder="Digite o código..."
          value={block.text}
          onChange={(event) => onChange({ text: event.target.value })}
          onScroll={syncScroll}
        />
      </div>
      <AddBelow onInsertAfter={onInsertAfter} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Equação (KaTeX)

export function EquationBlock({ block, onChange, onInsertAfter }: ExtensionBlockProps) {
  const [editing, setEditing] = useState(false);
  const source = block.equation ?? "";
  const rendered = useMemo(() => {
    try {
      return { html: katex.renderToString(source.trim() || "\\text{equação vazia}", { throwOnError: false, displayMode: true, strict: false, output: "html" }), error: null as string | null };
    } catch (error) {
      return { html: "", error: error instanceof Error ? error.message : "Expressão inválida." };
    }
  }, [source]);

  return (
    <div className="editor-extension-block editor-equation-block" onKeyDown={(event) => insertOnShortcut(event, onInsertAfter)}>
      {editing ? (
        <textarea
          className="editor-equation-input"
          data-block-id={block.id}
          aria-label="Fonte LaTeX da equação"
          spellCheck={false}
          rows={Math.max(2, source.split("\n").length)}
          placeholder={"Escreva em LaTeX: exemplo  e^{i\pi} + 1 = 0"}
          value={source}
          autoFocus
          onChange={(event) => onChange({ equation: event.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            insertOnShortcut(event, onInsertAfter);
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setEditing(false); }
          }}
        />
      ) : (
        <div
          className={`editor-equation-render${rendered.error ? " has-error" : ""}`}
          role="button"
          tabIndex={0}
          title="Clique para editar a equação"
          aria-label="Equação. Clique para editar o LaTeX."
          onClick={() => setEditing(true)}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setEditing(true); } }}
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      )}
      {rendered.error && editing && <p className="editor-extension-error" role="alert">{rendered.error}</p>}
      <div className="editor-equation-actions">
        <span className="editor-equation-hint">{editing ? "Ctrl+Enter ou Tab para sair" : "LaTeX via KaTeX · duplo comando $$"}</span>
        <button type="button" onClick={() => setEditing((value) => !value)}>{editing ? "Concluir" : "Editar"}</button>
        {source && <button className="editor-extension-danger" type="button" onClick={() => onChange({ equation: "" })}>Limpar</button>}
      </div>
      <AddBelow onInsertAfter={onInsertAfter} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Embeds (YouTube, Figma, mapas)

type EmbedTarget =
  | { kind: "youtube"; src: string; label: string }
  | { kind: "figma"; src: string; label: string }
  | { kind: "maps"; src: string; label: string }
  | { kind: "link"; label: string };

export function embedFromUrl(rawUrl: string): EmbedTarget {
  const value = rawUrl.trim();
  if (!value) return { kind: "link", label: "Embed" };
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^(www|m)\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.slice(1).split("/")[0];
      if (id) return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`, label: "Vídeo do YouTube" };
    }
    if (host === "youtube.com" || host === "music.youtube.com") {
      let id = url.searchParams.get("v");
      if (!id) {
        const match = url.pathname.match(/^\/(shorts|embed|live)\/([\w-]{6,})/);
        if (match) id = match[2];
      }
      if (id) return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`, label: "Vídeo do YouTube" };
    }
    if (host === "figma.com") return { kind: "figma", src: `https://www.figma.com/embed?embed_host=zotion&url=${encodeURIComponent(value)}`, label: "Protótipo do Figma" };
    if (host === "maps.google.com" || (host === "google.com" && url.pathname.startsWith("/maps"))) {
      const separator = url.search ? "&" : "?";
      return { kind: "maps", src: `${url.origin}${url.pathname}${url.search}${separator}output=embed`, label: "Mapa do Google" };
    }
  } catch { /* URL inválida: vira link simples. */ }
  return { kind: "link", label: "Link" };
}

export function EmbedBlock({ block, onChange, onInsertAfter }: ExtensionBlockProps) {
  const target = embedFromUrl(block.url ?? "");
  const isEmbeddable = target.kind === "youtube" || target.kind === "figma" || target.kind === "maps";
  return (
    <div className="editor-extension-block editor-embed-block" onKeyDown={(event) => insertOnShortcut(event, onInsertAfter)}>
      <div className="editor-embed-url-row">
        <input
          className="editor-embed-url"
          data-block-id={block.id}
          aria-label="URL do embed"
          type="url"
          inputMode="url"
          placeholder="Cole uma URL do YouTube, Figma ou Google Maps..."
          value={block.url ?? ""}
          onChange={(event) => onChange({ url: event.target.value, text: target.label })}
        />
      </div>
      {isEmbeddable ? (
        <iframe className="editor-embed-frame" src={target.src} title={target.label} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen />
      ) : (
        block.url?.trim() ? (
          <a className="editor-embed-fallback" href={block.url.trim()} target="_blank" rel="noreferrer noopener" aria-label={`${target.label} (abre em nova aba)`}>
            <span className="editor-embed-fallback-title">{target.label}</span>
            <span className="editor-embed-fallback-url">{block.url.trim()}</span>
            <span className="editor-embed-fallback-hint">YouTube, Figma e Google Maps incorporam diretamente; outros endereços viram um cartão de link.</span>
          </a>
        ) : (
          <div className="editor-embed-placeholder"><strong>Incorporar conteúdo</strong><span>YouTube, Figma e mapas do Google aparecem aqui dentro da página.</span></div>
        )
      )}
      <AddBelow onInsertAfter={onInsertAfter} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabela em Markdown inline

export const DEFAULT_TABLE_MARKDOWN = "| Coluna 1 | Coluna 2 |\n| --- | --- |\n| Célula | Célula |";

function parseMarkdownTable(markdown: string): { headers: string[]; rows: string[][] } | null {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith("|"));
  if (lines.length === 0) return null;
  const splitRow = (line: string): string[] => line.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
  const headers = splitRow(lines[0]);
  if (headers.length === 0) return null;
  let bodyStart = 1;
  if (lines.length > 1 && /^\|?[\s:|-]+\|?$/.test(lines[1]) && lines[1].includes("-")) bodyStart = 2;
  const rows = lines.slice(bodyStart).map(splitRow);
  const width = headers.length;
  const normalize = (cells: string[]) => cells.map((cell, index) => (index < width ? cell : ""));
  return { headers: normalize(headers), rows: rows.map(normalize) };
}

export function TableBlock({ block, onChange, onInsertAfter }: ExtensionBlockProps) {
  const [editing, setEditing] = useState(false);
  const source = block.tableMarkdown ?? block.text ?? "";
  const table = useMemo(() => parseMarkdownTable(source), [source]);
  return (
    <div className="editor-extension-block editor-table-block" onKeyDown={(event) => insertOnShortcut(event, onInsertAfter)}>
      {editing || !table ? (
        <>
          <textarea
            className="editor-table-input"
            data-block-id={block.id}
            aria-label="Tabela em Markdown"
            spellCheck={false}
            rows={Math.max(3, source.split("\n").filter((line) => line.trim()).length)}
            placeholder={"Tabela Markdown:\n| Nome | Valor |\n| --- | --- |\n| Exemplo | 1"}
            value={source}
            autoFocus
            onChange={(event) => onChange({ tableMarkdown: event.target.value })}
          />
          {!table && source.trim() !== "" && <p className="editor-extension-error" role="alert">Use linhas começando com | e um separador | --- | para renderizar a tabela.</p>}
        </>
      ) : (
        <div className="editor-table-wrap">
          <table className="editor-table-preview">
            <thead><tr>{table.headers.map((header, index) => <th key={index} scope="col">{header}</th>)}</tr></thead>
            <tbody>{table.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="editor-table-actions">
        <span className="editor-equation-hint">Markdown inline · {table ? `${table.rows.length} linha(s)` : "formato inválido"}</span>
        <button type="button" onClick={() => setEditing((value) => !value)}>{editing ? "Ver tabela" : "Editar Markdown"}</button>
      </div>
      <AddBelow onInsertAfter={onInsertAfter} />
    </div>
  );
}
