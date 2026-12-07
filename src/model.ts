export type BlockType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulleted"
  | "numbered"
  | "todo"
  | "quote"
  | "callout"
  | "code"
  | "meeting"
  | "toggle"
  | "image"
  | "bookmark"
  | "pageLink"
  | "divider"
  | "toc"
  | "equation"
  | "embed"
  | "table";

export interface MeetingActionItem {
  id: string;
  text: string;
  owner: string;
  done: boolean;
}

export interface MeetingNotesData {
  agenda: string;
  participants: string;
  transcript: string;
  summary: string;
  actionItems: MeetingActionItem[];
}

export interface ContentBlock {
  id: string;
  type: BlockType;
  text: string;
  /** HTML da formatação inline (negrito, itálico, código, link) quando o bloco tem rich text. */
  rich?: string;
  /** Emoji do marcador de um bloco de destaque (callout). */
  calloutIcon?: string;
  checked?: boolean;
  groupId?: string;
  meeting?: MeetingNotesData;
  details?: string;
  /** B1: estado colapsado de toggle (filhos ocultos). */
  collapsed?: boolean;
  imageData?: string;
  caption?: string;
  url?: string;
  targetPageId?: string;
  color?: string;
  background?: string;
  /** Linguagem de realce do bloco de código (highlight.js). */
  language?: string;
  /** Fonte LaTeX do bloco de equação (KaTeX). */
  equation?: string;
  /** Conteúdo Markdown do bloco de tabela. */
  tableMarkdown?: string;
  /** B1: blocos filhos (aninhamento). Toggle renderiza os filhos colapsados; listas podem indentar. */
  children?: ContentBlock[];
}

export type TaskStatus = "Not started" | "In progress" | "Done";
export type Priority = "Low" | "Medium" | "High";

export type DatabasePropertyType =
  | "Text"
  | "Number"
  | "Select"
  | "Multi-select"
  | "Date"
  | "Checkbox"
  | "URL"
  | "Email"
  | "Phone"
  | "Person"
  | "Relation"
  | "Rollup"
  | "Formula"
  | "Created"
  | "LastEdited"
  | "DateRange"
  | "CreatedBy"
  | "LastEditedBy";

export type RollupFunction =
  | "Show original"
  | "Show unique values"
  | "Count all"
  | "Count values"
  | "Count unique values"
  | "Count empty"
  | "Count not empty"
  | "Percent empty"
  | "Percent not empty"
  | "Sum"
  | "Average"
  | "Median"
  | "Min"
  | "Max"
  | "Range"
  | "Earliest date"
  | "Latest date"
  | "Date range";

export type DatabaseViewLayout = "Table" | "Board" | "List" | "Calendar" | "Gallery" | "Timeline" | "Chart" | "Form";
export type DatabaseFilterOperator =
  | "is"
  | "is-not"
  | "contains"
  | "does-not-contain"
  | "is-empty"
  | "is-not-empty"
  | "greater-than"
  | "less-than"
  | "on-or-before"
  | "on-or-after";

export interface DatabaseFilterRule {
  id: string;
  kind?: undefined;
  propertyId: string;
  operator: DatabaseFilterOperator;
  value: string;
}

export interface DatabaseFilterGroup {
  id: string;
  kind: "group";
  filterMatch: "AND" | "OR";
  children: DatabaseFilterNode[];
}

export type DatabaseFilterNode = DatabaseFilterRule | DatabaseFilterGroup;

export interface DatabaseSortRule {
  id: string;
  propertyId: string;
  direction: "Ascending" | "Descending";
}

export interface DatabaseViewSettings {
  id: string;
  name: string;
  layout: DatabaseViewLayout;
  filters: DatabaseFilterRule[];
  filterGroups?: DatabaseFilterGroup[];
  filterMatch: "AND" | "OR";
  sorts?: DatabaseSortRule[];
  groupPropertyId?: string;
  subGroupPropertyId?: string;
  sortPropertyId: string;
  sortDirection: "Ascending" | "Descending";
  formTitle?: string;
  formDescription?: string;
  formSubmitLabel?: string;
  formConfirmationTitle?: string;
  formConfirmationBody?: string;
  formQuestions?: Record<string, { enabled: boolean; required: boolean; description: string }>;
}

export type DatabasePropertyValue = string | number | boolean | string[] | null;

export interface DatabaseProperty {
  id: string;
  name: string;
  type: DatabasePropertyType;
  options?: string[];
  relationDatabaseId?: string;
  rollupRelationPropertyId?: string;
  rollupTargetPropertyId?: string;
  rollupFunction?: RollupFunction;
  formulaExpression?: string;
}

export interface DatabaseRow {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  startDate?: string;
  dueDate: string;
  assignee: string;
  category: string;
  properties?: Record<string, DatabasePropertyValue>;
  /** Linha criada em (preenchida automaticamente). */
  createdAt?: string;
  /** Última edição da linha (preenchida automaticamente a cada alteração). */
  updatedAt?: string;
  /** IDs de linhas nas quais esta linha depende (setas de dependência na Timeline). */
  dependsOn?: string[];
  /** Página da linha: ícone, descrição em blocos e comentários. */
  icon?: string;
  blocks?: ContentBlock[];
  comments?: PageComment[];
}

export interface PageComment {
  id: string;
  text: string;
  author: string;
  createdAt: string;
  updatedAt?: string;
  resolved?: boolean;
  parentId?: string;
}

export interface Page {
  id: string;
  title: string;
  icon: string;
  parentId: string | null;
  kind: "document" | "database";
  blocks: ContentBlock[];
  rows?: DatabaseRow[];
  databaseProperties?: DatabaseProperty[];
  databaseViews?: DatabaseViewSettings[];
  activeDatabaseViewId?: string;
  createdAt: string;
  updatedAt: string;
  teamspaceId?: string | null;
  cover?: string;
  font?: "default" | "serif" | "mono";
  fullWidth?: boolean;
  smallText?: boolean;
  locked?: boolean;
  showOutline?: boolean;
  comments?: PageComment[];
  deletedAt?: string;
  deletionGroupId?: string;
  archivedAt?: string;
  archiveGroupId?: string;
}

export interface WorkspaceData {
  version: 1;
  workspaceName: string;
  pages: Page[];
  activePageId: string;
  favorites: string[];
  theme: "light" | "dark" | "system";
  /** Cor de destaque (A3): id de ACCENT_OPTIONS; ausente = padrão (azul). */
  accent?: string;
}

/** Cores de destaque (A3): cada opção define acento e acento-suave para tema claro e escuro. */
export interface AccentOption {
  id: string;
  label: string;
  light: { accent: string; soft: string };
  dark: { accent: string; soft: string };
}

export const ACCENT_OPTIONS: AccentOption[] = [
  { id: "azul", label: "Azul (padrão)", light: { accent: "#356c9a", soft: "#e7f1fa" }, dark: { accent: "#8bbde4", soft: "#2a3b48" } },
  { id: "verde", label: "Verde", light: { accent: "#3f7d4e", soft: "#e9f5ec" }, dark: { accent: "#8ec89f", soft: "#2a3f2e" } },
  { id: "roxo", label: "Roxo", light: { accent: "#6b53b0", soft: "#f0ecfa" }, dark: { accent: "#b3a2e8", soft: "#322a4a" } },
  { id: "laranja", label: "Laranja", light: { accent: "#b45a1d", soft: "#faefe5" }, dark: { accent: "#e8a878", soft: "#43301f" } },
  { id: "rosa", label: "Rosa", light: { accent: "#b04a6b", soft: "#faeef2" }, dark: { accent: "#e8a2b8", soft: "#432732" } },
  { id: "teal", label: "Verde-azul", light: { accent: "#1f7a72", soft: "#e8f5f4" }, dark: { accent: "#8fd0c9", soft: "#1f3b38" } },
  { id: "dourado", label: "Dourado", light: { accent: "#96700f", soft: "#faf3e0" }, dark: { accent: "#e0c068", soft: "#3f3517" } },
  { id: "neutro", label: "Cinza neutro", light: { accent: "#50504d", soft: "#f0f0ee" }, dark: { accent: "#c0c0ba", soft: "#33342f" } },
];

export const DEFAULT_ACCENT_ID = "azul";

export const STATUS_OPTIONS: TaskStatus[] = ["Not started", "In progress", "Done"];
export const PRIORITY_OPTIONS: Priority[] = ["Low", "Medium", "High"];

const initialTime = "2026-10-22T12:00:00.000Z";

export function createInitialWorkspace(): WorkspaceData {
  return {
    version: 1,
    workspaceName: "Meu espaço de trabalho",
    activePageId: "welcome",
    favorites: ["welcome", "project-tracker"],
    theme: "light",
    pages: [
      {
        id: "welcome",
        title: "Boas-vindas ao seu espaço",
        icon: "👋",
        parentId: null,
        kind: "document",
        createdAt: initialTime,
        updatedAt: initialTime,
        blocks: [
          { id: "welcome-heading", type: "heading1", text: "Um espaço mais leve para trabalhar" },
          {
            id: "welcome-intro",
            type: "paragraph",
            text: "Reúna suas anotações, planos e projetos. Este espaço está pronto para ganhar a sua cara.",
          },
          { id: "welcome-spacer", type: "paragraph", text: "" },
          { id: "welcome-section", type: "heading2", text: "Comece com alguns blocos" },
          {
            id: "welcome-list-1",
            type: "bulleted",
            text: "Crie uma página para uma ideia, reunião ou projeto",
          },
          {
            id: "welcome-list-2",
            type: "bulleted",
            text: "Digite / em uma página para adicionar um bloco",
          },
          {
            id: "welcome-list-3",
            type: "bulleted",
            text: "Use uma base de dados para acompanhar o trabalho em um só lugar",
          },
          {
            id: "welcome-callout",
            type: "callout",
            text: "Suas alterações são salvas neste navegador. Exporte um backup pelo menu do espaço de trabalho.",
          },
        ],
      },
      {
        id: "meeting-notes",
        title: "Anotações de reunião",
        icon: "📝",
        parentId: null,
        kind: "document",
        createdAt: initialTime,
        updatedAt: initialTime,
        blocks: [
          {
            id: "meeting-block",
            type: "meeting",
            text: "Reunião semanal",
            meeting: { agenda: "", participants: "", transcript: "", summary: "", actionItems: [] },
          },
        ],
      },
      {
        id: "project-tracker",
        title: "Acompanhamento de projetos",
        icon: "📊",
        parentId: null,
        kind: "database",
        createdAt: initialTime,
        updatedAt: initialTime,
        blocks: [],
        databaseProperties: [
          { id: "property-impact", name: "Impacto", type: "Select", options: ["Alto", "Médio", "Baixo"] },
          { id: "property-review", name: "Revisão necessária", type: "Checkbox" },
          { id: "property-deliverables", name: "Entregas relacionadas", type: "Relation", relationDatabaseId: "deliverables" },
          { id: "property-planned-effort", name: "Esforço planejado", type: "Rollup", rollupRelationPropertyId: "property-deliverables", rollupTargetPropertyId: "property-effort", rollupFunction: "Sum" },
        ],
        rows: [
          {
            id: "row-northstar",
            title: "Lançamento do Northstar",
            status: "In progress",
            priority: "High",
            startDate: "2026-10-26",
            dueDate: "2026-11-04",
            assignee: "Alex Morgan",
            category: "Produto",
            properties: { "property-impact": "Alto", "property-review": true, "property-deliverables": ["delivery-interface", "delivery-analytics"] },
          },
          {
            id: "row-research",
            title: "Entrevistas com clientes",
            status: "Not started",
            priority: "Medium",
            startDate: "2026-10-28",
            dueDate: "2026-11-10",
            assignee: "Jordan Lee",
            category: "Pesquisa",
            properties: { "property-impact": "Médio", "property-review": false, "property-deliverables": ["delivery-interviews", "delivery-synthesis"] },
          },
          {
            id: "row-guide",
            title: "Publicar guia de integração",
            status: "Done",
            priority: "Low",
            startDate: "2026-10-19",
            dueDate: "2026-10-21",
            assignee: "Sam Taylor",
            category: "Operações",
            properties: { "property-impact": "Baixo", "property-review": false, "property-deliverables": ["delivery-guide-review"] },
          },
          {
            id: "row-review",
            title: "Revisar feedback do lançamento",
            status: "Not started",
            priority: "High",
            startDate: "2026-11-10",
            dueDate: "2026-11-15",
            assignee: "",
            category: "Produto",
            properties: { "property-impact": "Alto", "property-review": true, "property-deliverables": ["delivery-feedback"] },
          },
        ],
      },
      {
        id: "deliverables",
        title: "Entregas vinculadas",
        icon: "🧩",
        parentId: null,
        kind: "database",
        createdAt: initialTime,
        updatedAt: initialTime,
        blocks: [],
        databaseProperties: [{ id: "property-effort", name: "Pontos de esforço", type: "Number" }],
        rows: [
          { id: "delivery-interface", title: "Preparar interface de lançamento", status: "In progress", priority: "High", startDate: "2026-10-22", dueDate: "2026-10-29", assignee: "Alex Morgan", category: "Interface", properties: { "property-effort": 3 } },
          { id: "delivery-analytics", title: "Configurar métricas do produto", status: "Not started", priority: "Medium", startDate: "2026-10-24", dueDate: "2026-11-01", assignee: "Jordan Lee", category: "Análise", properties: { "property-effort": 5 } },
          { id: "delivery-interviews", title: "Conduzir entrevistas", status: "In progress", priority: "Medium", startDate: "2026-10-23", dueDate: "2026-11-03", assignee: "Jordan Lee", category: "Pesquisa", properties: { "property-effort": 2 } },
          { id: "delivery-synthesis", title: "Sintetizar entrevistas", status: "Not started", priority: "Medium", startDate: "2026-10-30", dueDate: "2026-11-07", assignee: "Jordan Lee", category: "Pesquisa", properties: { "property-effort": 4 } },
          { id: "delivery-guide-review", title: "Revisar guia de integração", status: "Done", priority: "Low", startDate: "2026-10-19", dueDate: "2026-10-21", assignee: "Sam Taylor", category: "Documentação", properties: { "property-effort": 5 } },
          { id: "delivery-feedback", title: "Classificar feedback", status: "Not started", priority: "High", startDate: "2026-11-10", dueDate: "2026-11-12", assignee: "Alex Morgan", category: "Feedback", properties: { "property-effort": 2 } },
        ],
      },
      {
        id: "product-brief",
        title: "Resumo do produto",
        icon: "💡",
        parentId: null,
        kind: "document",
        createdAt: initialTime,
        updatedAt: initialTime,
        blocks: [
          { id: "brief-heading", type: "heading1", text: "Um lugar claro para cada ideia" },
          { id: "brief-p1", type: "paragraph", text: "Use esta página para definir um problema, o público e o resultado esperado antes de começar." },
          { id: "brief-h2", type: "heading2", text: "A oportunidade" },
          { id: "brief-p2", type: "paragraph", text: "O que está atrapalhando hoje? Descreva a necessidade em poucas frases diretas." },
          { id: "brief-h3", type: "heading2", text: "Como será o sucesso" },
          { id: "brief-check", type: "todo", text: "Definir um resultado mensurável", checked: false },
        ],
      },
    ],
  };
}

export function makeId(prefix = "item"): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function createEmptyMeetingData(): MeetingNotesData {
  return { agenda: "", participants: "", transcript: "", summary: "", actionItems: [] };
}

export function createDefaultDatabaseView(): DatabaseViewSettings {
  return {
    id: "view-table-default",
    name: "Tabela",
    layout: "Table",
    filters: [],
    filterGroups: [],
    filterMatch: "AND",
    sorts: [],
    groupPropertyId: "",
    subGroupPropertyId: "",
    sortPropertyId: "",
    sortDirection: "Ascending",
  };
}

export function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Salvo";
  return `Editado às ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}
