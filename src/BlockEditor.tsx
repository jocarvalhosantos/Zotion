import { createContext, createElement, useContext, useCallback, useEffect, useRef, useState } from "react";
import type { ClipboardEvent, CSSProperties, FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { ArrowDown, ArrowUp, Bold, Code, Copy, Italic, Link2, Plus, Trash2, Unlink, X } from "lucide-react";
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import type { DraggableAttributes } from "@dnd-kit/core";
import { makeId } from "./model";
import type { ContentBlock, BlockType, Page } from "./model";
import { createEmptyMeetingData } from "./model";
import {
  cloneBlock,
  findBlock,
  findBlockPath,
  findParent,
  flattenBlocks,
  indentBlockInTree,
  insertBlockInTree,
  moveSiblingInTree,
  outdentBlockInTree,
  reidBlock,
  removeBlockInTree,
  replaceBlockInTree,
  replaceBlocksInTree,
  siblingsAtPath,
  updateBlockInTree,
} from "./blockTree";
import { MeetingNotesBlock } from "./MeetingNotesBlock";
import { deleteMeetingAudioForBlock, listMeetingAudioSegments } from "./meetingAudioStore";
import { BlockColorMenu, BookmarkBlock, ImageBlock, PageLinkBlock, ToggleBlock } from "./EditorExtensions";
import { CodeBlock, EmbedBlock, EquationBlock, TableBlock, DEFAULT_TABLE_MARKDOWN } from "./AdvancedBlocks";
import { useConfirm } from "./WorkspacePanels";
import { loadRichCopy, saveRichCopy } from "./richClipboardStore";
import { htmlToBlocks } from "./webPaste";
import { enrichNotionBlocksFromV3, isNotionClipboard, NOTION_BLOCKS_MIME, notionHtmlToBlocks, parseNotionBlocksV3 } from "./notionPaste";

interface BlockEditorProps {
  blocks: ContentBlock[];
  onChange: (blocks: ContentBlock[]) => void;
  pages?: Page[];
  onNavigate?: (id: string) => void;
}

interface BlockCommand {
  label: string;
  shortcut: string;
  description: string;
  type: BlockType;
}

const COMMANDS: BlockCommand[] = [
  { label: "Texto", shortcut: "text", description: "Comece a escrever livremente.", type: "paragraph" },
  { label: "Título 1", shortcut: "h1", description: "Título de seção grande.", type: "heading1" },
  { label: "Título 2", shortcut: "h2", description: "Título de seção médio.", type: "heading2" },
  { label: "Título 3", shortcut: "h3", description: "Título de seção pequeno.", type: "heading3" },
  { label: "Lista com marcadores", shortcut: "bullet", description: "Crie uma lista com marcadores.", type: "bulleted" },
  { label: "Lista numerada", shortcut: "numbered", description: "Crie uma lista numerada.", type: "numbered" },
  { label: "Lista de tarefas", shortcut: "todo", description: "Acompanhe uma tarefa com uma caixa de seleção.", type: "todo" },
  { label: "Lista recolhível", shortcut: "toggle", description: "Organize detalhes que podem ser expandidos ou recolhidos.", type: "toggle" },
  { label: "Citação", shortcut: "quote", description: "Adicione uma citação ou destaque.", type: "quote" },
  { label: "Destaque", shortcut: "callout", description: "Realce uma anotação útil.", type: "callout" },
  { label: "Código", shortcut: "code", description: "Adicione um bloco de código com realce sintático.", type: "code" },
  { label: "Equação", shortcut: "equation", description: "Escreva matemática em LaTeX (KaTeX).", type: "equation" },
  { label: "Embed", shortcut: "embed", description: "Incorpore vídeos do YouTube, Figma e mapas do Google.", type: "embed" },
  { label: "Tabela", shortcut: "table", description: "Tabela em Markdown inline com preview.", type: "table" },
  { label: "Gravação de reunião", shortcut: "meet", description: "Prepare a pauta, grave o microfone e registre ações localmente.", type: "meeting" },
  { label: "Imagem", shortcut: "image", description: "Envie uma imagem local de até 20 MB e adicione uma legenda.", type: "image" },
  { label: "Favorito da web", shortcut: "bookmark", description: "Guarde um endereço da web em um cartão.", type: "bookmark" },
  { label: "Link para página", shortcut: "link", description: "Vincule e abra outra página deste workspace.", type: "pageLink" },
  { label: "Divisor", shortcut: "divider", description: "Separe seções com uma linha.", type: "divider" },
  { label: "Sumário", shortcut: "toc", description: "Lista os títulos da página para navegar entre seções.", type: "toc" },
];

const richBlockClipboard = new Map<string, ContentBlock[]>();
const BLOCK_COLOR_IDS = new Set(["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]);
const RICH_TEXT_TYPES = new Set<BlockType>(["paragraph", "heading1", "heading2", "heading3", "bulleted", "numbered", "todo", "quote", "callout"]);
const CALLOUT_ICONS = ["💡", "⚠️", "❗", "ℹ️", "✅", "❌", "📌", "🚨", "🎯", "⭐", "🔥", "🧠", "📝", "📊", "📅", "🔒", "🚧", "🏆", "🎉", "🌱", "🧪", "💬", "➕", "🔖", "💭", "🤔", "🙌", "👀", "❤️", "💚", "⚡", "🎨", "🛠️", "🧭", "📎", "🔗", "🕐", "📈", "🧩", "🗂️", "🧮", "📐", "🏠", "🌍", "🔍", "☕", "🚀", "📣", "🪄", "🍀", "🌊", "🎬", "📚"];

function isBlockColor(value: string | undefined): boolean {
  return Boolean(value && BLOCK_COLOR_IDS.has(value));
}

function blockColorStyle(block: ContentBlock): CSSProperties {
  return {
    ...(isBlockColor(block.color) ? { "--block-text-color": `var(--editor-color-${block.color})` } : {}),
    ...(isBlockColor(block.background) ? { "--block-background-color": `var(--editor-background-${block.background})` } : {}),
  } as CSSProperties;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function isRichTextBlock(block: ContentBlock): boolean {
  return RICH_TEXT_TYPES.has(block.type);
}

function initialRichHtml(block: ContentBlock): string {
  return block.rich ?? escapeHtml(block.text);
}

/** Text offset of the selection boundary inside a rich-text block (<br> counts as one character, like innerText). */
function selectionOffset(root: HTMLElement, useStart: boolean): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return root.innerText.length;
  const range = selection.getRangeAt(0);
  const boundaryNode = useStart ? range.startContainer : range.endContainer;
  const boundaryOffset = useStart ? range.startOffset : range.endOffset;
  if (!root.contains(boundaryNode)) return root.innerText.length;
  const preRange = range.cloneRange();
  preRange.selectNodeContents(root);
  preRange.setEnd(boundaryNode, boundaryOffset);
  const container = document.createElement("div");
  container.appendChild(preRange.cloneContents());
  container.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return (container.textContent ?? "").length;
}

function caretOffset(root: HTMLElement): number {
  return selectionOffset(root, false);
}

function placeCaretAtOffset(root: HTMLElement, offset: number): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let node: Node | null = walker.nextNode();
  let placed = false;
  while (node) {
    const length = (node as Text).length;
    if (remaining <= length) {
      range.setStart(node, Math.max(0, remaining));
      placed = true;
      break;
    }
    remaining -= length;
    node = walker.nextNode();
  }
  if (!placed) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else {
    range.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function toggleInlineCode(): void {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  const anchor = range.commonAncestorContainer;
  const inCode = (anchor instanceof HTMLElement ? anchor : anchor.parentElement)?.closest("code");
  if (inCode) {
    const parent = inCode.parentNode;
    if (parent) {
      while (inCode.firstChild) parent.insertBefore(inCode.firstChild, inCode);
      parent.removeChild(inCode);
    }
    return;
  }
  try {
    const code = document.createElement("code");
    range.surroundContents(code);
  } catch {
    const code = document.createElement("code");
    code.appendChild(range.extractContents());
    range.insertNode(code);
  }
}

interface RichTextEditableProps {
  block: ContentBlock;
  /** S4: títulos renderizam como tags semânticas h1/h2/h3. */
  tag?: "div" | "h1" | "h2" | "h3";
  ariaLabel: string;
  ariaControls?: string;
  ariaActiveDescendant?: string;
  placeholder?: string;
  onInput: (element: HTMLElement) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>, element: HTMLElement) => void;
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onCopy: (event: ClipboardEvent<HTMLElement>) => void;
  onCut: (event: ClipboardEvent<HTMLElement>) => void;
  onFocus: () => void;
}

/** Uncontrolled contenteditable that mirrors Notion-like plain text plus inline formatting. */
function RichTextEditable({ block, tag = "div", ariaLabel, ariaControls, ariaActiveDescendant, placeholder, onInput, onKeyDown, onPaste, onCopy, onCut, onFocus }: RichTextEditableProps) {
  const ref = useRef<HTMLElement>(null);
  const initialHtml = initialRichHtml(block);

  useEffect(() => {
    const element = ref.current;
    if (element && element.innerHTML !== initialHtml) element.innerHTML = initialHtml;
  });

  return createElement(tag, {
    ref,
    className: "block-input block-editable",
    "data-block-id": block.id,
    "data-placeholder": placeholder,
    contentEditable: true,
    suppressContentEditableWarning: true,
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": ariaLabel,
    "aria-controls": ariaControls,
    "aria-activedescendant": ariaActiveDescendant,
    spellCheck: true,
    onInput: (event: FormEvent<HTMLElement>) => onInput(event.currentTarget),
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => onKeyDown(event, event.currentTarget),
    onPaste,
    onCopy,
    onCut,
    onFocus,
  });
}

function normalizeCommandSearch(value: string): string {
  return value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

// ---------------------------------------------------------------------------
// Drag & drop de blocos (dnd-kit)

interface DragHandleValue {
  attributes: DraggableAttributes;
  listeners: Record<string, unknown> | undefined;
}

const DragHandleContext = createContext<DragHandleValue | null>(null);

/** Wrapper de linha sortable: aplica transform/transition do dnd-kit e expõe o handle via contexto. */
function SortableBlockRow({ id, children }: { id: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <DragHandleContext.Provider value={{ attributes, listeners }}>
      <div ref={setNodeRef} data-sortable-block={id} className={`block-sortable${isDragging ? " is-dragging" : ""}`} style={{ transform: DndCSS.Transform.toString(transform), transition }}>
        {children}
      </div>
    </DragHandleContext.Provider>
  );
}

/** Alça ⋮≡ que aparece no hover: arrasta o bloco; clique simples abre o menu de ações. */
function BlockHandle({ onOpen }: { onOpen: () => void }) {
  const handle = useContext(DragHandleContext);
  return (
    <button
      className="block-handle"
      type="button"
      aria-label="Arrastar para reordenar ou abrir ações do bloco"
      title="Arrastar para reordenar · clique para ações"
      {...(handle?.attributes ?? {})}
      {...(handle?.listeners ?? {})}
      onClick={(event) => { event.stopPropagation(); onOpen(); }}
    >
      <span className="drag-glyph" aria-hidden="true">⋮≡</span>
    </button>
  );
}

function markdownShortcutType(text: string): BlockType | undefined {
  if (text === "### ") return "heading3";
  if (text === "## ") return "heading2";
  if (text === "# ") return "heading1";
  if (text === "-") return "bulleted";
  if (["- ", "* ", "+ "].includes(text)) return "bulleted";
  if (text === "1. ") return "numbered";
  if (text === "[ ]") return "todo";
  if (text === "[]" || text === "[] ") return "todo";
  if (text === '" ') return "quote";
  if (text === "> ") return "toggle";
  if (text === "---") return "divider";
  if (text === "$$") return "equation";
  return undefined;
}

// B1: movimento de blocos por id, em qualquer profundidade da árvore.
function moveBlockId(blocks: ContentBlock[], id: string, step: -1 | 1): ContentBlock[] {
  const path = findBlockPath(blocks, id);
  if (!path) return blocks;
  const siblings = siblingsAtPath(blocks, path.slice(0, -1));
  const index = path[path.length - 1];
  if (!siblings) return blocks;
  return moveSiblingInTree(blocks, id, index + step);
}

/** Move a seleção (blocos contíguos na ordem de leitura) um passo para cima/baixo. */
function moveSelectedBlocksId(blocks: ContentBlock[], selectedIds: string[], step: -1 | 1): ContentBlock[] {
  const selected = new Set(selectedIds);
  const order = flattenBlocks(blocks);
  let next = blocks;
  if (step === -1) {
    for (let index = 1; index < order.length; index += 1) {
      if (selected.has(order[index].id) && !selected.has(order[index - 1].id)) {
        next = moveBlockId(next, order[index].id, -1);
      }
    }
  } else {
    for (let index = order.length - 2; index >= 0; index -= 1) {
      if (selected.has(order[index].id) && !selected.has(order[index + 1].id)) {
        next = moveBlockId(next, order[index].id, 1);
      }
    }
  }
  return next;
}

function blockPlainText(block: ContentBlock): string {
  // B1: toggle leva o texto dos filhos (recursivo); `details` foi migrado p/ children.
  if (block.type === "toggle") return [block.text, ...(block.children ?? []).map(blockPlainText)].filter(Boolean).join("\n");
  if (block.type === "image") return block.caption || block.text || "Imagem";
  if (block.type === "bookmark") return [block.text, block.url].filter(Boolean).join("\n");
  if (block.type === "toc") return "Sumário";
  return block.text;
}

/** Sumário como bloco: lista os títulos da página usando o mesmo scroll da outline existente. */
function TocBlock({ blocks }: { blocks: ContentBlock[] }) {
  const headings = blocks.filter((item) => item.type.startsWith("heading"));
  return (
    <div className="block-toc" aria-label="Sumário da página">
      <strong className="block-toc-title">NESTA PÁGINA</strong>
      {headings.length === 0
        ? <p className="block-toc-empty">Adicione títulos (Título 1, 2 ou 3) para gerar o sumário.</p>
        : <div className="block-toc-list">{headings.map((heading) => (
          <button
            key={heading.id}
            type="button"
            className="block-toc-item"
            style={{ paddingLeft: heading.type === "heading3" ? 18 : heading.type === "heading2" ? 9 : 0 }}
            onClick={() => document.querySelector(`[data-block-id="${CSS.escape(heading.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
          >
            {heading.text || "Sem título"}
          </button>
        ))}</div>}
    </div>
  );
}

export function BlockEditor({ blocks, onChange, pages = [], onNavigate }: BlockEditorProps) {
  const [slashBlockId, setSlashBlockId] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [menuBlockId, setMenuBlockId] = useState<string | null>(null);
  const [copyNotice, setCopyNotice] = useState("");
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [selectionCursorId, setSelectionCursorId] = useState<string | null>(null);
  const [busyMeetingIds, setBusyMeetingIds] = useState<string[]>([]);
  const [formatToolbar, setFormatToolbar] = useState<{ blockId: string; x: number; y: number; below?: boolean } | null>(null);
  const [calloutIconBlockId, setCalloutIconBlockId] = useState<string | null>(null);
  const { confirm: askConfirm, dialog: confirmDialog } = useConfirm();
  const selectedBlockSet = new Set(selectedBlockIds);

  // B1: ordem de leitura da árvore (pais antes dos filhos). Seleção, navegação
  // por setas e numeração usam a lista plana; mutações usam os ops de blockTree.
  const flatBlocks = flattenBlocks(blocks);
  const flatIndexById = new Map(flatBlocks.map((item, index) => [item.id, index]));

  const activeSlashQuery = flatBlocks.find((block) => block.id === slashBlockId)?.text;

  useEffect(() => {
    if (slashBlockId) document.getElementById(`slash-option-${slashBlockId}-${slashIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [slashBlockId, slashIndex, activeSlashQuery]);

  useEffect(() => {
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) { setFormatToolbar(null); return; }
      const anchor = selection.anchorNode;
      const element = (anchor instanceof HTMLElement ? anchor : anchor?.parentElement)?.closest?.(".block-editable") as HTMLElement | null;
      if (!element?.dataset.blockId) { setFormatToolbar(null); return; }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) { setFormatToolbar(null); return; }
      // A1: mantém a toolbar dentro da viewport (telas pequenas) e a vira
      // para baixo da seleção quando não há espaço acima.
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
      const x = Math.min(Math.max(100, rect.left + rect.width / 2), viewportWidth - 100);
      const below = rect.top < 60;
      setFormatToolbar({ blockId: element.dataset.blockId, x, y: below ? rect.bottom : rect.top, below });
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  // S4: Escape fecha qualquer popover do editor (menu do bloco, seletor de ícone
  // do callout, menu de comandos), independentemente de onde o foco está.
  useEffect(() => {
    if (!slashBlockId && !calloutIconBlockId && !menuBlockId) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSlashBlockId(null);
      setCalloutIconBlockId(null);
      setMenuBlockId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slashBlockId, calloutIconBlockId, menuBlockId]);

  const handleRecorderBusyChange = useCallback((blockId: string, busy: boolean) => {
    setBusyMeetingIds((current) => busy
      ? current.includes(blockId) ? current : [...current, blockId]
      : current.filter((id) => id !== blockId));
  }, []);

  const clearSelection = () => {
    setSelectedBlockIds([]);
    setSelectionAnchorId(null);
    setSelectionCursorId(null);
  };

  const selectRange = (anchorId: string, targetId: string) => {
    const anchorIndex = flatIndexById.get(anchorId) ?? -1;
    const targetIndex = flatIndexById.get(targetId) ?? -1;
    if (anchorIndex < 0 || targetIndex < 0) {
      setSelectedBlockIds([targetId]);
      setSelectionAnchorId(targetId);
      setSelectionCursorId(targetId);
      return;
    }
    const first = Math.min(anchorIndex, targetIndex);
    const last = Math.max(anchorIndex, targetIndex);
    setSelectedBlockIds(flatBlocks.slice(first, last + 1).map((block) => block.id));
    setSelectionAnchorId(anchorId);
    setSelectionCursorId(targetId);
  };

  const getSelectedBlocks = () => flatBlocks.filter((block) => selectedBlockSet.has(block.id));

  const selectedContentBlocks = getSelectedBlocks();
  const selectedIndices = selectedContentBlocks.map((block) => flatIndexById.get(block.id) ?? -1);
  const selectionIsContiguous = selectedIndices.length === selectedBlockIds.length
    && selectedIndices.length > 0
    && Math.max(...selectedIndices) - Math.min(...selectedIndices) === selectedIndices.length - 1;
  const selectedGroupId = selectedContentBlocks[0]?.groupId;
  const canUngroupSelection = selectionIsContiguous
    && Boolean(selectedGroupId)
    && selectedContentBlocks.every((block) => block.groupId === selectedGroupId);
  const canGroupSelection = selectionIsContiguous
    && selectedContentBlocks.length > 1
    && selectedContentBlocks.every((block) => !block.groupId);

  // B1: mutação por id — encontra o bloco em qualquer profundidade da árvore.
  const updateBlock = (id: string, update: Partial<ContentBlock>) => {
    onChange(updateBlockInTree(blocks, id, update));
  };

  const removeMeetingBlocks = async (removedBlocks: ContentBlock[], commit: () => void) => {
    const meetingIds = removedBlocks.filter((block) => block.type === "meeting").map((block) => block.id);
    if (meetingIds.some((id) => busyMeetingIds.includes(id))) {
      window.alert("Encerre ou aguarde o salvamento da gravação antes de excluir este bloco.");
      return;
    }

    let recordedCount = 0;
    try {
      const recordings = await Promise.all(meetingIds.map((id) => listMeetingAudioSegments(id)));
      recordedCount = recordings.reduce((total, items) => total + items.length, 0);
    } catch (error) {
      window.alert(error instanceof Error ? `Não foi possível verificar os áudios salvos: ${error.message}` : "Não foi possível verificar os áudios salvos.");
      return;
    }

    if (recordedCount > 0) {
      const confirmed = await askConfirm({ title: "Excluir blocos de reunião", message: `Excluir também ${recordedCount} ${recordedCount === 1 ? "trecho de áudio" : "trechos de áudio"} salvo(s) neste navegador? Exporte os arquivos antes, se quiser mantê-los.`, confirmLabel: "Excluir tudo" });
      if (!confirmed) return;
    }
    if (recordedCount > 0) {
      try {
        await Promise.all(meetingIds.map((id) => deleteMeetingAudioForBlock(id)));
      } catch (error) {
        window.alert(error instanceof Error ? `Não foi possível excluir os áudios: ${error.message}` : "Não foi possível excluir os áudios.");
        return;
      }
    }
    commit();
  };

  const focusBlock = (id: string, cursor?: number) => {
    requestAnimationFrame(() => {
      const element = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`);
      if (!element) return;
      element.focus();
      const typed = element as HTMLInputElement;
      if (typeof typed.setSelectionRange === "function" && cursor !== undefined) {
        typed.setSelectionRange(cursor, cursor);
        return;
      }
      if (element.classList.contains("block-editable")) placeCaretAtOffset(element, cursor === undefined ? Number.POSITIVE_INFINITY : cursor);
    });
  };

  const commitEditable = (element: HTMLElement) => {
    const blockId = element.dataset.blockId;
    const block = blockId ? blocks.find((item) => item.id === blockId) : undefined;
    if (!blockId || !block) return;
    updateBlock(blockId, { text: element.innerText, rich: element.innerHTML });
  };

  const applyLinkCommand = (element: HTMLElement) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    const inLink = (anchor instanceof HTMLElement ? anchor : anchor.parentElement)?.closest("a");
    const promptMessage = inLink ? "Endereço do link (deixe em branco para remover):" : "Endereço do link:";
    const raw = window.prompt(promptMessage, inLink?.getAttribute("href") ?? "");
    if (raw === null) return;
    const url = raw.trim();
    if (!url) {
      if (inLink) { document.execCommand("unlink"); commitEditable(element); }
      return;
    }
    let validUrl: string | undefined;
    try {
      const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
      if (["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) validUrl = parsed.href;
    } catch { /* endereço inválido */ }
    if (!validUrl) { window.alert("Informe um endereço válido que comece com http:// ou https://."); return; }
    if (inLink) {
      inLink.setAttribute("href", validUrl);
      commitEditable(element);
      return;
    }
    try {
      const link = document.createElement("a");
      link.href = validUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      range.surroundContents(link);
    } catch {
      const link = document.createElement("a");
      link.href = validUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(range.extractContents());
      range.insertNode(link);
    }
    commitEditable(element);
  };

  const applyRichCommand = (blockId: string, command: "bold" | "italic" | "code" | "link" | "unlink") => {
    const element = document.querySelector<HTMLElement>(`.block-editable[data-block-id="${CSS.escape(blockId)}"]`);
    if (!element) return;
    element.focus();
    if (command === "link") { applyLinkCommand(element); return; }
    if (command === "code") { toggleInlineCode(); }
    else if (command === "bold") { document.execCommand("bold"); }
    else if (command === "italic") { document.execCommand("italic"); }
    else if (command === "unlink") { document.execCommand("unlink"); }
    commitEditable(element);
  };

  const applyCommand = (blockId: string, command: BlockCommand) => {
    const previous = findBlock(blocks, blockId);
    let next = updateBlockInTree(blocks, blockId, {
      type: command.type, text: "", rich: undefined, checked: false,
      meeting: command.type === "meeting" ? createEmptyMeetingData() : undefined,
      details: undefined, imageData: undefined, caption: undefined, url: undefined, targetPageId: undefined,
      equation: command.type === "equation" ? "" : undefined,
      tableMarkdown: command.type === "table" ? DEFAULT_TABLE_MARKDOWN : undefined,
      language: command.type === "code" ? "plaintext" : undefined,
      // B1: novo toggle já nasce com um parágrafo filho para escrever dentro.
      children: command.type === "toggle" ? [{ id: makeId("block"), type: "paragraph", text: "" }] : undefined,
    });
    // B1: saindo do toggle, os filhos são promovidos a irmãos logo após o bloco.
    if (previous?.type === "toggle" && command.type !== "toggle") {
      let afterId = blockId;
      for (const child of previous.children ?? []) {
        next = insertBlockInTree(next, child, afterId);
        afterId = child.id;
      }
    }
    onChange(next);
    setSlashBlockId(null);
    setSlashIndex(0);
    setMenuBlockId(null);
    focusBlock(blockId, 0);
  };

  // B1: inserção/exclusão/duplicação por id (valem para blocos aninhados).
  const insertAfterId = (id: string, text = "", type: BlockType = "paragraph") => {
    const block: ContentBlock = { id: makeId("block"), type, text, checked: false, meeting: type === "meeting" ? createEmptyMeetingData() : undefined };
    onChange(insertBlockInTree(blocks, block, id));
    setSlashBlockId(null);
    focusBlock(block.id, 0);
  };

  const deleteBlockId = (id: string) => {
    const removedBlock = findBlock(blocks, id);
    if (!removedBlock) return;
    const removedFlatIndex = flatIndexById.get(id) ?? 0;
    const flatCount = flatBlocks.length;
    if (removedBlock.type === "meeting") {
      void removeMeetingBlocks([removedBlock], () => {
        if (flatCount === 1) updateBlock(removedBlock.id, { type: "paragraph", text: "", checked: false, meeting: undefined, children: undefined });
        else onChange(removeBlockInTree(blocks, removedBlock.id));
        setMenuBlockId(null);
      });
      return;
    }
    if (flatCount === 1) {
      updateBlock(removedBlock.id, { type: "paragraph", text: "", checked: false, details: undefined, imageData: undefined, caption: undefined, url: undefined, targetPageId: undefined, children: undefined });
      setMenuBlockId(null);
      focusBlock(removedBlock.id, 0);
      return;
    }
    const next = removeBlockInTree(blocks, removedBlock.id);
    onChange(next);
    setMenuBlockId(null);
    const flat = flattenBlocks(next);
    focusBlock(flat[Math.max(0, removedFlatIndex - 1)]?.id ?? flat[0].id);
  };

  const duplicateBlockId = (id: string) => {
    const original = findBlock(blocks, id);
    if (!original) return;
    const duplicate = reidBlock(original, makeId);
    onChange(insertBlockInTree(blocks, duplicate, id));
    setMenuBlockId(null);
    focusBlock(duplicate.id);
  };

  const rememberCopiedBlocks = (copiedBlocks: ContentBlock[]) => {
    const copyId = makeId("copy");
    // B1: clone profundo — a cópia não muda se o original (ou seus filhos) mudar.
    const stored = copiedBlocks.map((block) => cloneBlock(block));
    richBlockClipboard.set(copyId, stored);
    if (richBlockClipboard.size > 50) {
      const oldestCopyId = richBlockClipboard.keys().next().value;
      if (oldestCopyId) richBlockClipboard.delete(oldestCopyId);
    }
    // Keep a copy in IndexedDB so a reload (F5) does not lose the rich paste.
    void saveRichCopy(copyId, stored).catch(() => { /* o clipboard em memória continua valendo nesta sessão */ });
    return copyId;
  };

  const clipboardHtml = (copyId: string, copiedBlocks: ContentBlock[]) =>
    `${copiedBlocks.map((block) => `<p>${escapeHtml(blockPlainText(block)).replaceAll("\n", "<br>")}</p>`).join("")}<!-- workspace-lab:${copyId} -->`;

  const setRichClipboardData = (clipboardData: DataTransfer, copiedBlocks: ContentBlock[]) => {
    const copyId = rememberCopiedBlocks(copiedBlocks);
    clipboardData.setData("text/plain", copiedBlocks.map(blockPlainText).join("\n"));
    clipboardData.setData("text/html", clipboardHtml(copyId, copiedBlocks));
  };

  const copyBlocks = async (copiedBlocks: ContentBlock[]) => {
    if (!copiedBlocks.length) return;
    const copyId = rememberCopiedBlocks(copiedBlocks);
    const text = copiedBlocks.map(blockPlainText).join("\n");
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Rich clipboard unavailable");
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([clipboardHtml(copyId, copiedBlocks)], { type: "text/html" }),
      })]);
      setCopyNotice(copiedBlocks.length === 1
        ? "Bloco copiado. Ao colar nesta sessão, o tipo e o conteúdo serão preservados."
        : `${copiedBlocks.length} blocos copiados. Ao colar nesta sessão, os tipos e conteúdos serão preservados.`);
    } catch {
      richBlockClipboard.delete(copyId);
      try {
        await navigator.clipboard.writeText(text);
        setCopyNotice("Texto copiado. A estrutura dos blocos não foi incluída pelo navegador.");
      } catch {
        setCopyNotice("Não foi possível copiar. Verifique a permissão de área de transferência do navegador.");
      }
    }
    setMenuBlockId(null);
    window.setTimeout(() => setCopyNotice(""), 4500);
  };

  const copyBlock = async (block: ContentBlock) => copyBlocks([block]);

  const duplicateSelectedBlocks = () => {
    const selected = getSelectedBlocks();
    if (!selected.length) return;
    const preservesGroup = selected.length > 1 && Boolean(selected[0].groupId) && selected.every((block) => block.groupId === selected[0].groupId);
    const duplicateGroupId = preservesGroup ? makeId("block-group") : undefined;
    const duplicates = selected.map((block) => {
      // B1: re-id profundo — filhos duplicados não colidem com a subárvore original.
      const duplicate = reidBlock(block, makeId);
      if (duplicateGroupId) duplicate.groupId = duplicateGroupId;
      else delete duplicate.groupId;
      return duplicate;
    });
    // Insere cada cópia depois do último selecionado (encadeando os ids).
    let next = blocks;
    let afterId = selected[selected.length - 1].id;
    for (const duplicate of duplicates) {
      next = insertBlockInTree(next, duplicate, afterId);
      afterId = duplicate.id;
    }
    onChange(next);
    setSelectedBlockIds(duplicates.map((block) => block.id));
    setSelectionAnchorId(duplicates[0].id);
    setSelectionCursorId(duplicates.at(-1)!.id);
    setMenuBlockId(null);
    focusBlock(duplicates[0].id);
  };

  const deleteSelectedBlocks = () => {
    const selected = getSelectedBlocks();
    if (!selected.length) return;
    const firstSelectedIndex = flatIndexById.get(selected[0].id) ?? 0;
    void removeMeetingBlocks(selected, () => {
      let next = blocks;
      for (const id of selectedBlockIds) next = removeBlockInTree(next, id);
      if (!flattenBlocks(next).length) next = [{ id: makeId("block"), type: "paragraph", text: "" }];
      onChange(next);
      clearSelection();
      setMenuBlockId(null);
      const flat = flattenBlocks(next);
      focusBlock(flat[Math.min(firstSelectedIndex, flat.length - 1)].id, 0);
    });
  };

  const moveSelection = (step: -1 | 1) => {
    if (!selectedBlockIds.length) return;
    onChange(moveSelectedBlocksId(blocks, selectedBlockIds, step));
  };

  const groupSelectedBlocks = () => {
    if (!canGroupSelection) return;
    const groupId = makeId("block-group");
    let next = blocks;
    for (const id of selectedBlockIds) next = updateBlockInTree(next, id, { groupId });
    onChange(next);
  };

  const ungroupSelectedBlocks = () => {
    if (!canUngroupSelection || !selectedGroupId) return;
    let next = blocks;
    for (const id of selectedBlockIds) {
      const target = findBlock(next, id);
      if (!target || target.groupId !== selectedGroupId) continue;
      const ungrouped = { ...cloneBlock(target) };
      delete ungrouped.groupId;
      next = replaceBlockInTree(next, id, ungrouped);
    }
    onChange(next);
  };

  const handleBlockMouseDown = (event: ReactMouseEvent<HTMLDivElement>, blockId: string) => {
    if (!event.shiftKey) return;
    event.preventDefault();
    setSlashBlockId(null);
    setMenuBlockId(null);
    if (event.altKey || event.metaKey) {
      const next = selectedBlockSet.has(blockId)
        ? selectedBlockIds.filter((id) => id !== blockId)
        : [...selectedBlockIds, blockId];
      const order = new Map(flatBlocks.map((block, index) => [block.id, index]));
      setSelectedBlockIds(next.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)));
      setSelectionAnchorId(blockId);
      setSelectionCursorId(blockId);
    } else {
      selectRange(selectionAnchorId ?? blockId, blockId);
    }
    focusBlock(blockId);
  };

  const applyPastedBlocks = (copiedBlocks: ContentBlock[], block: ContentBlock, head: string, tail: string) => {
    const replacements: ContentBlock[] = [];
    if (head) replacements.push({ ...cloneBlock(block), text: head });
    const copiedGroupCounts = new Map<string, number>();
    for (const copied of copiedBlocks) {
      if (copied.groupId) copiedGroupCounts.set(copied.groupId, (copiedGroupCounts.get(copied.groupId) ?? 0) + 1);
    }
    const pastedGroupIds = new Map<string, string>();
    const pasted = copiedBlocks.map((copied) => {
      // B1: re-id profundo — subárvores coladas não colidem com os originais.
      const pastedBlock = reidBlock(copied, makeId);
      if (copied.groupId && (copiedGroupCounts.get(copied.groupId) ?? 0) > 1) {
        if (!pastedGroupIds.has(copied.groupId)) pastedGroupIds.set(copied.groupId, makeId("block-group"));
        pastedBlock.groupId = pastedGroupIds.get(copied.groupId)!;
      } else {
        delete pastedBlock.groupId;
      }
      return pastedBlock;
    });
    replacements.push(...pasted);
    if (tail) replacements.push({ ...cloneBlock(block), id: makeId("block"), text: tail });

    // B1: substitui o bloco pelo conjunto de blocos, na mesma posição na árvore.
    onChange(replaceBlocksInTree(blocks, block.id, replacements));
    setMenuBlockId(null);
    focusBlock((tail ? replacements.at(-1) : pasted.at(-1))!.id, 0);
  };

  const pasteBlock = (event: ClipboardEvent<HTMLElement | HTMLTextAreaElement>, block: ContentBlock) => {
    const html = event.clipboardData.getData("text/html");
    const copyId = html.match(/<!--\s*workspace-lab:(copy-[a-f0-9-]+)\s*-->/i)?.[1];
    const input = event.currentTarget as HTMLTextAreaElement | HTMLElement;
    if (copyId) {
      // Our own rich copy: always intercept (synchronously) and split the block around the caret.
      event.preventDefault();
      const isTextarea = typeof (input as HTMLTextAreaElement).selectionStart === "number";
      const head = isTextarea ? block.text.slice(0, (input as HTMLTextAreaElement).selectionStart) : block.text.slice(0, caretOffset(input as HTMLElement));
      const tail = isTextarea ? block.text.slice((input as HTMLTextAreaElement).selectionEnd) : block.text.slice(caretOffset(input as HTMLElement));
      const cached = richBlockClipboard.get(copyId);
      if (cached?.length) {
        applyPastedBlocks(cached, block, head, tail);
        return;
      }
      // After a reload the in-memory copy is gone; recover it from IndexedDB.
      void loadRichCopy(copyId).then((loaded) => {
        if (loaded?.length) applyPastedBlocks(loaded, block, head, tail);
      }).catch(() => setCopyNotice("A cópia rich expirou. Cole o texto novamente normalmente."));
      return;
    }
    if (!isRichTextBlock(block)) return;
    // External paste: HTML da web → blocos Zotion (#4b); sem HTML, texto puro.
    event.preventDefault();
    const isTextarea = typeof (input as HTMLTextAreaElement).selectionStart === "number";
    const head = isTextarea ? block.text.slice(0, (input as HTMLTextAreaElement).selectionStart) : block.text.slice(0, caretOffset(input as HTMLElement));
    const tail = isTextarea ? block.text.slice((input as HTMLTextAreaElement).selectionEnd) : block.text.slice(caretOffset(input as HTMLElement));
    const plainText = event.clipboardData.getData("text/plain").replace(/\r\n/g, "\n");
    if (isNotionClipboard(Array.from(event.clipboardData.types))) {
      // C3: clipboard do Notion real — parser próprio (callouts, toggles, colunas, v3).
      const notionV3 = event.clipboardData.getData(NOTION_BLOCKS_MIME);
      let notionBlocks = html.trim() && html.length < 500_000 ? notionHtmlToBlocks(html) : [];
      if (!notionBlocks.length) notionBlocks = parseNotionBlocksV3(notionV3, html) ?? [];
      if (notionBlocks.length) {
        applyPastedBlocks(enrichNotionBlocksFromV3(notionBlocks, notionV3), block, head, tail);
        return;
      }
    }
    if (html.trim() && html.length < 500_000) {
      const webBlocks = htmlToBlocks(html);
      const isSinglePlainParagraph = webBlocks.length === 1 && webBlocks[0].type === "paragraph" && !(webBlocks[0].rich ?? "").includes("<");
      if (webBlocks.length && !isSinglePlainParagraph) {
        applyPastedBlocks(webBlocks, block, head, tail);
        return;
      }
    }
    if (plainText.includes("\n")) {
      applyPastedBlocks(plainText.split("\n").map((line) => ({ id: makeId("block"), type: "paragraph" as const, text: line })), block, head, tail);
      return;
    }
    if (plainText) document.execCommand("insertText", false, plainText);
    commitEditable(input as HTMLElement);
  };

  const onTextChange = (block: ContentBlock, text: string, input: HTMLTextAreaElement) => {
    const shortcutType = block.type === "paragraph" && markdownShortcutType(text);
    if (shortcutType) {
      updateBlock(block.id, shortcutType === "toggle" ? { type: shortcutType, text: "", checked: false, children: [{ id: makeId("block"), type: "paragraph", text: "" }] } : { type: shortcutType, text: "", checked: false });
      setSlashBlockId(null);
      setMenuBlockId(null);
      // Mesma restauração de foco do caminho de comando (applyCommand): o
      // re-render troca o elemento editável e o caret se perderia sem isso.
      focusBlock(block.id, 0);
      return;
    }
    updateBlock(block.id, { text });
    input.style.height = "auto";
    input.style.height = `${Math.max(26, input.scrollHeight)}px`;
    if (text.startsWith("/") && text.split("\n").length === 1) {
      setSlashBlockId(block.id);
      setSlashIndex(0);
    } else if (slashBlockId === block.id) {
      setSlashBlockId(null);
    }
  };

  const onEditableInput = (block: ContentBlock, element: HTMLElement) => {
    const text = element.innerText;
    const shortcutType = block.type === "paragraph" && markdownShortcutType(text);
    if (shortcutType) {
      // B1: atalho "> " no caminho rich também nasce com parágrafo filho (idem onTextChange).
      updateBlock(block.id, shortcutType === "toggle"
        ? { type: shortcutType, text: "", rich: undefined, checked: false, children: [{ id: makeId("block"), type: "paragraph", text: "" }] }
        : { type: shortcutType, text: "", rich: undefined, checked: false });
      setSlashBlockId(null);
      setMenuBlockId(null);
      // Mesma restauração de foco do caminho de comando (applyCommand).
      focusBlock(block.id, 0);
      return;
    }
    updateBlock(block.id, { text, rich: element.innerHTML });
    if (text.startsWith("/") && text.split("\n").length === 1) {
      setSlashBlockId(block.id);
      setSlashIndex(0);
    } else if (slashBlockId === block.id) {
      setSlashBlockId(null);
    }
  };

  const onEditableCopy = (event: ClipboardEvent<HTMLElement>, block: ContentBlock) => {
    const selection = window.getSelection();
    if (!selectedBlockSet.has(block.id) || !selection?.isCollapsed) return;
    const copied = getSelectedBlocks();
    if (!copied.length) return;
    try {
      setRichClipboardData(event.clipboardData, copied);
      event.preventDefault();
      setCopyNotice(`${copied.length} ${copied.length === 1 ? "bloco copiado" : "blocos copiados"}.`);
    } catch {
      /* copia padrão do navegador */
    }
  };

  const onEditableCut = (event: ClipboardEvent<HTMLElement>, block: ContentBlock) => {
    const selection = window.getSelection();
    if (!selectedBlockSet.has(block.id) || !selection?.isCollapsed) return;
    const copied = getSelectedBlocks();
    if (!copied.length) return;
    try {
      setRichClipboardData(event.clipboardData, copied);
      event.preventDefault();
      deleteSelectedBlocks();
    } catch {
      /* corte padrão do navegador */
    }
  };

  const onBlockKeyDown = (event: ReactKeyboardEvent<HTMLElement>, block: ContentBlock, element: HTMLElement, slash: { open: boolean; visible: boolean; matches: BlockCommand[] }) => {
    const index = flatIndexById.get(block.id) ?? 0;
    const isEditable = element.classList.contains("block-editable");
    const selection = window.getSelection();
    const collapsed = isEditable ? (selection?.isCollapsed ?? true) : (element as HTMLTextAreaElement).selectionStart === (element as HTMLTextAreaElement).selectionEnd;
    const startOffset = isEditable ? selectionOffset(element, true) : ((element as HTMLTextAreaElement).selectionStart ?? 0);
    const endOffset = isEditable ? selectionOffset(element, false) : ((element as HTMLTextAreaElement).selectionEnd ?? 0);

    if (slash.open && event.key === "Escape") {
      event.preventDefault();
      setSlashBlockId(null);
      return;
    }
    // S4: Escape fecha o seletor de ícone do callout aberto no bloco focado.
    if (event.key === "Escape" && calloutIconBlockId === block.id) {
      event.preventDefault();
      setCalloutIconBlockId(null);
      return;
    }
    if (slash.visible && event.key === "ArrowDown") {
      event.preventDefault();
      setSlashIndex((value) => Math.min(value + 1, slash.matches.length - 1));
      return;
    }
    if (slash.visible && event.key === "ArrowUp") {
      event.preventDefault();
      setSlashIndex((value) => Math.max(value - 1, 0));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (selectedBlockIds.length > 0) {
        clearSelection();
      } else {
        setSelectedBlockIds([block.id]);
        setSelectionAnchorId(block.id);
        setSelectionCursorId(block.id);
      }
      return;
    }
    const hasCommandModifier = event.ctrlKey || event.metaKey;
    if (isEditable && hasCommandModifier && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === "b") { event.preventDefault(); document.execCommand("bold"); commitEditable(element); return; }
      if (key === "i") { event.preventDefault(); document.execCommand("italic"); commitEditable(element); return; }
      if (key === "e") { event.preventDefault(); toggleInlineCode(); commitEditable(element); return; }
      if (key === "k") {
        event.preventDefault();
        event.stopPropagation();
        applyLinkCommand(element);
        return;
      }
    }
    // B1: Tab/Shift+Tab indenta/dedenta o bloco (estilo Notion), em qualquer profundidade.
    if (event.key === "Tab" && !hasCommandModifier) {
      event.preventDefault();
      const next = event.shiftKey ? outdentBlockInTree(blocks, block.id) : indentBlockInTree(blocks, block.id);
      if (next !== blocks) {
        onChange(next);
        focusBlock(block.id);
      }
      return;
    }
    if (hasCommandModifier && event.key.toLowerCase() === "a" && !selectedBlockSet.has(block.id)) {
      event.preventDefault();
      setSelectedBlockIds([block.id]);
      setSelectionAnchorId(block.id);
      setSelectionCursorId(block.id);
      return;
    }
    if (hasCommandModifier && event.key.toLowerCase() === "d" && selectedBlockSet.has(block.id)) {
      event.preventDefault();
      duplicateSelectedBlocks();
      return;
    }
    if (hasCommandModifier && event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && selectedBlockSet.has(block.id)) {
      event.preventDefault();
      moveSelection(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.shiftKey && !hasCommandModifier && (event.key === "ArrowUp" || event.key === "ArrowDown") && selectedBlockSet.has(block.id)) {
      const currentIndex = flatIndexById.get(selectionCursorId ?? block.id) ?? index;
      const targetIndex = currentIndex + (event.key === "ArrowUp" ? -1 : 1);
      if (targetIndex >= 0 && targetIndex < flatBlocks.length) {
        event.preventDefault();
        selectRange(selectionAnchorId ?? block.id, flatBlocks[targetIndex].id);
        focusBlock(flatBlocks[targetIndex].id);
      }
      return;
    }
    if (!hasCommandModifier && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && selectedBlockSet.has(block.id)) {
      const currentIndex = flatIndexById.get(block.id) ?? index;
      const targetIndex = currentIndex + (event.key === "ArrowUp" ? -1 : 1);
      if (targetIndex >= 0 && targetIndex < flatBlocks.length) {
        event.preventDefault();
        const targetId = flatBlocks[targetIndex].id;
        setSelectedBlockIds([targetId]);
        setSelectionAnchorId(targetId);
        setSelectionCursorId(targetId);
        focusBlock(targetId);
      }
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && selectedBlockSet.has(block.id) && collapsed) {
      event.preventDefault();
      deleteSelectedBlocks();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (slash.visible) {
        applyCommand(block.id, slash.matches[Math.min(slashIndex, slash.matches.length - 1)]);
        return;
      }
      const before = block.text.slice(0, startOffset);
      const after = block.text.slice(endOffset);
      if (!block.text && ["numbered", "bulleted", "todo"].includes(block.type)) {
        updateBlock(block.id, { type: "paragraph", rich: undefined, checked: false });
        return;
      }
      // S4: Enter após um título cria um parágrafo, nunca outro título (comportamento do Notion).
      const nextType: BlockType = block.type === "heading1" || block.type === "heading2" || block.type === "heading3" ? "paragraph" : block.type;
      const nextBlock: ContentBlock = { id: makeId("block"), type: nextType, text: after, checked: false, color: block.color, background: block.background };
      // B1: divide o bloco (mesma posição na árvore) e insere o irmão seguinte.
      let next = updateBlockInTree(blocks, block.id, { text: before, rich: isEditable && endOffset === block.text.length && startOffset === 0 ? block.rich : undefined });
      next = insertBlockInTree(next, nextBlock, block.id);
      onChange(next);
      setSlashBlockId(null);
      focusBlock(nextBlock.id, 0);
      return;
    }
    if (isEditable && event.key === "Enter" && event.shiftKey) {
      event.preventDefault();
      document.execCommand("insertLineBreak");
      commitEditable(element);
      return;
    }
    if (event.key === "Backspace" && block.text.length === 0 && flatBlocks.length > 1) {
      event.preventDefault();
      deleteBlockId(block.id);
    }
  };

  const numberedPositions = flatBlocks.reduce<number[]>((positions, block, index) => {
    positions.push(block.type === "numbered" ? (positions[index - 1] ?? 0) + 1 : 0);
    return positions;
  }, []);

  // Drag & drop de blocos (handle ⋮≡ na gutter).
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = blocks.findIndex((item) => item.id === active.id);
    const to = blocks.findIndex((item) => item.id === over.id);
    if (from < 0 || to < 0) return;
    onChange(arrayMove(blocks, from, to));
  };
  const sortableBlockIds = blocks.map((block) => block.id);

  // B1: renderiza a linha do bloco + a subárvore de filhos, recursivamente.
  // Apenas blocos do topo (depth 0) são arrastáveis; filhos usam alça inativa.
  const renderBlockRow = (block: ContentBlock, depth: number) => {
    const flatIndex = flatIndexById.get(block.id) ?? 0;
    const groupClassName = block.groupId
      ? ` is-block-grouped${flatIndex === 0 || flatBlocks[flatIndex - 1]?.groupId !== block.groupId ? " is-block-group-start" : ""}${flatIndex === flatBlocks.length - 1 || flatBlocks[flatIndex + 1]?.groupId !== block.groupId ? " is-block-group-end" : ""}`
      : "";
    const query = block.text.startsWith("/") ? normalizeCommandSearch(block.text.slice(1).trim()) : "";
    const matches = query
      ? COMMANDS.filter((command) => normalizeCommandSearch(`${command.label} ${command.shortcut} ${command.type}`).includes(query))
      : COMMANDS;
    const slashMenuOpen = slashBlockId === block.id;
    const showSlashMenu = slashMenuOpen && matches.length > 0;
    const parent = findParent(blocks, block.id);
    const siblings = parent?.children ?? blocks;
    const siblingIndex = siblings.findIndex((item) => item.id === block.id);

    return (
      <div
        key={block.id}
        className={`block-row block-${block.type}${groupClassName}${isBlockColor(block.color) ? " has-block-text-color" : ""}${isBlockColor(block.background) ? " has-block-background" : ""} ${selectedBlockSet.has(block.id) ? "is-block-selected" : ""}`}
        style={blockColorStyle(block)}
        onMouseDown={(event) => handleBlockMouseDown(event, block.id)}
        onClick={(event) => {
          if (event.shiftKey) return;
          setSelectionAnchorId(block.id);
          setSelectionCursorId(block.id);
          if (!selectedBlockSet.has(block.id)) setSelectedBlockIds([]);
        }}
      >
      <div className="block-gutter">
        {depth === 0
          ? <BlockHandle onOpen={() => setMenuBlockId(menuBlockId === block.id ? null : block.id)} />
          : <span className="block-handle-spacer" aria-hidden="true"><span className="drag-glyph" aria-hidden="true">⋮≡</span></span>}
        {menuBlockId === block.id && (
          <div className="block-menu" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setMenuBlockId(null); } }}>
            <button type="button" onClick={() => void copyBlock(block)}><Copy size={14} /> Copiar bloco</button>
            <button type="button" onClick={() => duplicateBlockId(block.id)}><Copy size={14} /> Duplicar</button>
            <button type="button" onClick={() => { onChange(moveBlockId(blocks, block.id, -1)); setMenuBlockId(null); }} disabled={siblingIndex === 0}><ArrowUp size={14} /> Mover para cima</button>
            <button type="button" onClick={() => { onChange(moveBlockId(blocks, block.id, 1)); setMenuBlockId(null); }} disabled={siblingIndex === siblings.length - 1}><ArrowDown size={14} /> Mover para baixo</button>
            <button className="danger-action" type="button" onClick={() => deleteBlockId(block.id)}><Trash2 size={14} /> Excluir</button>
            <BlockColorMenu block={block} onChange={(update) => updateBlock(block.id, update)} />
          </div>
        )}
      </div>

      {block.type === "code" ? (
        <CodeBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "equation" ? (
        <EquationBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "embed" ? (
        <EmbedBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "table" ? (
        <TableBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "meeting" ? (
        <MeetingNotesBlock
          block={block}
          onChange={(update) => updateBlock(block.id, update)}
          onRecorderBusyChange={handleRecorderBusyChange}
        />
      ) : block.type === "toggle" ? (
        <ToggleBlock
          block={block}
          onChange={(update) => updateBlock(block.id, update)}
          onInsertAfter={() => insertAfterId(block.id)}
          onAddChild={() => {
            const child: ContentBlock = { id: makeId("block"), type: "paragraph", text: "" };
            updateBlock(block.id, { children: [...(block.children ?? []), child] });
            focusBlock(child.id, 0);
          }}
        />
      ) : block.type === "image" ? (
        <ImageBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "bookmark" ? (
        <BookmarkBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} />
      ) : block.type === "pageLink" ? (
        <PageLinkBlock block={block} onChange={(update) => updateBlock(block.id, update)} onInsertAfter={() => insertAfterId(block.id)} pages={pages} onNavigate={onNavigate} />
      ) : block.type === "divider" ? (
        <button className="divider-block" type="button" aria-label="Divisor. Pressione Enter para adicionar um bloco abaixo." onClick={() => insertAfterId(block.id)}><span /></button>
      ) : block.type === "toc" ? (
        <div className="block-content-wrap">
          <TocBlock blocks={flatBlocks} />
        </div>
      ) : (
        <div className="block-content-wrap">
          {block.type === "todo" && (
            <button
              className={`todo-checkbox ${block.checked ? "is-checked" : ""}`}
              type="button"
              aria-label={block.checked ? "Marcar tarefa como pendente" : "Marcar tarefa como concluída"}
              onClick={() => updateBlock(block.id, { checked: !block.checked })}
            >
              {block.checked && <span>✓</span>}
            </button>
          )}
          {block.type === "bulleted" && <span className="list-marker bullet-marker" aria-hidden="true">•</span>}
          {block.type === "numbered" && <span className="list-marker number-marker" aria-hidden="true">{numberedPositions[flatIndex]}.</span>}
          {block.type === "callout" && (
            <span className="callout-marker-wrap">
              <button
                className="callout-icon-button"
                type="button"
                title="Escolher ícone do destaque"
                aria-label="Escolher ícone do destaque"
                onClick={(event) => { event.stopPropagation(); setCalloutIconBlockId(calloutIconBlockId === block.id ? null : block.id); }}
              >
                {block.calloutIcon ?? "✦"}
              </button>
              {calloutIconBlockId === block.id && (
                <span className="callout-icon-picker popover-menu" role="listbox" aria-label="Escolher ícone do destaque" onMouseDown={(event) => event.preventDefault()} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setCalloutIconBlockId(null); } }}>
                  <span className="callout-icon-picker-reset"><button type="button" aria-selected={!block.calloutIcon} title="Sem ícone" onClick={() => { updateBlock(block.id, { calloutIcon: undefined }); setCalloutIconBlockId(null); }}>∅</button></span>
                  {CALLOUT_ICONS.map((icon) => <button type="button" key={icon} role="option" aria-selected={block.calloutIcon === icon} onClick={() => { updateBlock(block.id, { calloutIcon: icon }); setCalloutIconBlockId(null); }}>{icon}</button>)}
                </span>
              )}
            </span>
          )}
          {isRichTextBlock(block) ? (
            <RichTextEditable
              block={block}
              tag={block.type === "heading1" ? "h1" : block.type === "heading2" ? "h2" : block.type === "heading3" ? "h3" : "div"}
              ariaLabel={`Bloco ${block.type.replace("heading", "título ")}`}
              ariaControls={slashMenuOpen ? `slash-menu-${block.id}` : undefined}
              ariaActiveDescendant={showSlashMenu ? `slash-option-${block.id}-${Math.min(slashIndex, matches.length - 1)}` : undefined}
              placeholder={block.type === "paragraph" ? "Digite '/' para ver os comandos..." : undefined}
              onInput={(element) => {
                onEditableInput(block, element);
                if (selectedBlockSet.has(block.id)) clearSelection();
              }}
              onKeyDown={(event, element) => onBlockKeyDown(event, block, element, { open: slashMenuOpen, visible: showSlashMenu, matches })}
              onPaste={(event) => pasteBlock(event, block)}
              onCopy={(event) => onEditableCopy(event, block)}
              onCut={(event) => onEditableCut(event, block)}
              onFocus={() => setMenuBlockId(null)}
            />
          ) : (
            <textarea
              className="block-input"
              data-block-id={block.id}
              aria-label={`Bloco ${block.type.replace("heading", "título ")}`}
              aria-controls={slashMenuOpen ? `slash-menu-${block.id}` : undefined}
              aria-activedescendant={showSlashMenu ? `slash-option-${block.id}-${Math.min(slashIndex, matches.length - 1)}` : undefined}
              rows={Math.max(1, block.text.split("\n").length)}
              value={block.text}
              spellCheck
              placeholder={block.type === "paragraph" ? "Digite '/' para ver os comandos..." : ""}
              onFocus={() => setMenuBlockId(null)}
              onChange={(event) => {
                onTextChange(block, event.target.value, event.target);
                if (selectedBlockSet.has(block.id)) clearSelection();
              }}
              onCopy={(event) => {
                if (!selectedBlockSet.has(block.id) || event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;
                const copied = getSelectedBlocks();
                if (!copied.length) return;
                try {
                  setRichClipboardData(event.clipboardData, copied);
                  event.preventDefault();
                  setCopyNotice(`${copied.length} ${copied.length === 1 ? "bloco copiado" : "blocos copiados"}.`);
                } catch {
                  return;
                }
              }}
              onCut={(event) => {
                if (!selectedBlockSet.has(block.id) || event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;
                const copied = getSelectedBlocks();
                if (!copied.length) return;
                try {
                  setRichClipboardData(event.clipboardData, copied);
                  event.preventDefault();
                  deleteSelectedBlocks();
                } catch {
                  return;
                }
              }}
              onPaste={(event) => pasteBlock(event, block)}
              onKeyDown={(event) => onBlockKeyDown(event, block, event.currentTarget, { open: slashMenuOpen, visible: showSlashMenu, matches })}
            />
          )}
          {block.type === "todo" && block.checked && <span className="completed-sr-only">Concluída</span>}
          {slashMenuOpen && (
            <div className="slash-menu" id={`slash-menu-${block.id}`} role="listbox" aria-label="Inserir um bloco" onMouseDown={(event) => event.preventDefault()}>
              <div className="slash-menu-label">TODOS OS BLOCOS · {matches.length} {matches.length === 1 ? "COMANDO" : "COMANDOS"}</div>
              {!matches.length && <div className="slash-menu-empty">Nenhum comando encontrado. Tente /image, /toggle, /bookmark, /link ou /meet.</div>}
              {matches.map((command, commandIndex) => (
                <button
                  type="button"
                  role="option"
                  id={`slash-option-${block.id}-${commandIndex}`}
                  aria-selected={slashIndex === commandIndex}
                  className={slashIndex === commandIndex ? "selected" : ""}
                  key={command.shortcut}
                  onMouseEnter={() => setSlashIndex(commandIndex)}
                  onClick={() => applyCommand(block.id, command)}
                >
                  <span className={`command-icon command-${command.type}`}>{command.type === "todo" ? "☐" : command.type === "divider" ? "—" : command.type.startsWith("heading") ? "T" : command.type === "quote" ? "“" : command.type === "code" ? "</>" : command.type === "equation" ? "∑" : command.type === "embed" ? "⧉" : command.type === "table" ? "▦" : command.type === "bulleted" ? "•" : command.type === "numbered" ? "1." : command.type === "callout" ? "✦" : command.type === "toggle" ? "▸" : command.type === "image" ? "▧" : command.type === "bookmark" ? "↗" : command.type === "pageLink" ? "↪" : command.type === "meeting" ? "◉" : command.type === "toc" ? "☰" : "¶"}</span>
                  <span><strong>{command.label}</strong><small>{command.description}</small></span>
                  <kbd>/{command.shortcut}</kbd>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {block.children?.length ? (
        <div className={"block-children" + (block.type === "toggle" && block.collapsed ? " is-collapsed" : "")} onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
          {block.children.map((child) => renderBlockRow(child, depth + 1))}
        </div>
      ) : null}
      </div>
    );
  };

  return (
    <div className="block-editor" onClick={() => { setMenuBlockId(null); setCalloutIconBlockId(null); }}>
      {confirmDialog}
      {formatToolbar && (
        <div className={`format-toolbar${formatToolbar.below ? " is-below" : ""}`} role="toolbar" aria-label="Formatação do texto selecionado" style={{ left: formatToolbar.x, top: formatToolbar.y }} onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.preventDefault()}>
          <button type="button" title="Negrito (Ctrl+B)" aria-label="Negrito" onClick={() => applyRichCommand(formatToolbar.blockId, "bold")}><Bold size={14} /></button>
          <button type="button" title="Itálico (Ctrl+I)" aria-label="Itálico" onClick={() => applyRichCommand(formatToolbar.blockId, "italic")}><Italic size={14} /></button>
          <button type="button" title="Código inline (Ctrl+E)" aria-label="Código inline" onClick={() => applyRichCommand(formatToolbar.blockId, "code")}><Code size={14} /></button>
          <button type="button" title="Link (Ctrl+K)" aria-label="Adicionar link" onClick={() => applyRichCommand(formatToolbar.blockId, "link")}><Link2 size={14} /></button>
          <button type="button" title="Remover link" aria-label="Remover link" onClick={() => applyRichCommand(formatToolbar.blockId, "unlink")}><Unlink size={14} /></button>
        </div>
      )}
      {selectedContentBlocks.length > 0 && (
        <div className="block-selection-toolbar" role="toolbar" aria-label="Ações dos blocos selecionados" onClick={(event) => event.stopPropagation()}>
          <strong>{selectedContentBlocks.length} {selectedContentBlocks.length === 1 ? "bloco selecionado" : "blocos selecionados"}</strong>
          <button type="button" aria-label="Copiar seleção" onClick={() => void copyBlocks(selectedContentBlocks)}><Copy size={14} /> Copiar</button>
          <button type="button" aria-label="Duplicar seleção" onClick={duplicateSelectedBlocks}><Copy size={14} /> Duplicar</button>
          <button type="button" aria-label={canUngroupSelection ? "Desagrupar blocos selecionados" : "Agrupar blocos selecionados"} onClick={canUngroupSelection ? ungroupSelectedBlocks : groupSelectedBlocks} disabled={!canUngroupSelection && !canGroupSelection}>{canUngroupSelection ? "Desagrupar" : "Agrupar"}</button>
          <button type="button" aria-label="Mover seleção para cima" onClick={() => moveSelection(-1)}><ArrowUp size={14} /> Para cima</button>
          <button type="button" aria-label="Mover seleção para baixo" onClick={() => moveSelection(1)}><ArrowDown size={14} /> Para baixo</button>
          <button className="selection-danger-action" type="button" aria-label="Excluir seleção" onClick={deleteSelectedBlocks}><Trash2 size={14} /> Excluir</button>
          <button className="selection-clear-action" type="button" aria-label="Limpar seleção" onClick={clearSelection}><X size={14} /></button>
          <span>Shift + clique seleciona um intervalo · Agrupar exige blocos contíguos · Ctrl + D duplica · Delete exclui</span>
        </div>
      )}
      <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={sortableBlockIds} strategy={verticalListSortingStrategy}>
        {blocks.map((block) => (
          <SortableBlockRow key={block.id} id={block.id}>
            {renderBlockRow(block, 0)}
          </SortableBlockRow>
        ))}
        </SortableContext>
      </DndContext>
      <button className="add-block-button" type="button" onClick={() => { const last = blocks.at(-1); if (last) insertAfterId(last.id); else onChange([{ id: makeId("block"), type: "paragraph", text: "" }]); }}><Plus size={15} /> Adicionar bloco</button>
      {copyNotice && <div className="block-copy-notice" role="status">{copyNotice}</div>}
      <div className="editor-hint">Digite <kbd>/</kbd> para ver comandos <span>·</span> Use <kbd>#</kbd>, <kbd>-</kbd> ou <kbd>[ ]</kbd> no início da linha <span>·</span> <kbd>Enter</kbd> cria um bloco <span>·</span> Selecione texto e use <kbd>Ctrl</kbd>+<kbd>B</kbd> <kbd>Ctrl</kbd>+<kbd>I</kbd> <kbd>Ctrl</kbd>+<kbd>E</kbd> <kbd>Ctrl</kbd>+<kbd>K</kbd></div>
    </div>
  );
}
