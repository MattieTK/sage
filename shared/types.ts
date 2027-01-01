// Core data model. Everything that syncs is an "entity" identified by (kind, id),
// and every change is an Op that sets fields with a hybrid-logical-clock timestamp.
// Merging is last-writer-wins per field, which makes sync commutative and idempotent.

export type ID = string;

/**
 * The kinds of entity this build knows how to read. An op or a state may carry a kind it doesn't: one that a
 * newer build added, reaching a tab left open since before a deploy, a device that hasn't updated, or a
 * server rolled back. Such an entity is kept, merged, stored and passed on exactly like any other, and
 * simply not interpreted (shared/store.ts), so nothing a newer build wrote is lost on the way through an
 * older one.
 */
export type EntityKind = 'collection' | 'page' | 'block' | 'plugin' | 'setting' | 'comment';

export const KNOWN_KINDS: readonly EntityKind[] = ['collection', 'page', 'block', 'plugin', 'setting', 'comment'];

/**
 * The kinds every build has known since the first. Builds from before unknown kinds were kept would break on
 * any other, so an app that doesn't say it keeps them (`hello.kinds`) is only ever sent these. This list never
 * grows: a kind added later is one that only builds which keep unknown kinds can be sent.
 */
export const BASE_KINDS: readonly string[] = ['collection', 'page', 'block', 'plugin', 'setting'];

/** a name a kind may have, known to this build or not: short, lower-case, nothing that could be mistaken for a key or a path */
export const validKind = (k: unknown): k is string => typeof k === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(k);

export interface Op {
  /** entity kind */
  k: EntityKind;
  /** entity id */
  id: ID;
  /** fields to set (undefined values are not allowed; use null to clear) */
  f: Record<string, unknown>;
  /** HLC timestamp of this write */
  t: string;
  /** actor id (user id, or `agent:<name>`) */
  a?: string;
}

/** starter content Sage can put in a workspace: a guided tutorial, or sample data to try things on */
export type SeedSet = 'tutorial' | 'sample';

export interface EntityBase {
  id: ID;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  updatedBy?: string;
  deleted?: boolean | null;
  /** the starter content this was created as, so it can be removed later without touching anything people wrote */
  seed?: SeedSet | null;
}

/** Pages and collections record when they went to the trash and who put it there, in the same write as `deleted`
    (so a later change, which moves `updatedAt`, doesn't move it). Restoring clears them. */
export interface Trashable {
  trashedAt?: number | null;
  trashedBy?: string | null;
}

// ---------- Collections ----------

export type FieldType =
  | 'text'
  | 'number'
  | 'choice'
  | 'datetime'
  | 'user'
  | 'record'
  | 'tag'
  | 'url'
  | 'file'
  | 'image'
  | 'checkbox'
  | 'formula';

export interface Choice {
  id: string;
  label: string;
  color?: string;
}

export interface Field {
  id: string;
  label: string;
  type: FieldType;
  icon?: string;
  many?: boolean;
  choices?: Choice[];
  /** for `record` fields: restrict to pages of this collection */
  filterCollection?: string;
  readOnly?: boolean;
  /** formula source: a restricted expression evaluated by the client */
  formula?: string;
  numberFormat?: 'plain' | 'currency' | 'percent';
}

export type ViewType = 'list' | 'table' | 'board' | 'gallery' | 'calendar' | 'custom';

export type TaskProgress = 'all' | 'top' | 'leaves';

export interface View {
  id: string;
  label: string;
  type: ViewType;
  icon?: string;
  fieldIds?: string[];
  sortFieldId?: string; // field id, or 'title' | 'created' | 'modified' | 'custom'
  sortDir?: 'asc' | 'desc';
  groupFieldId?: string;
  /** boards: the columns folded to a strip, by the value they group ('' is the "No <property>" column) */
  foldedGroups?: string[];
  dateFieldId?: string;
  coverFieldId?: string;
  /** filter query in the query language */
  query?: string;
  /** dynamic collections: source collection ids (empty = all) */
  sources?: string[];
  showPreviews?: boolean;
  /** boards and galleries: leave sub-pages out, so a board of projects isn't also a board of their specs and drafts */
  hideSubPages?: boolean;
  /** Which tasks count towards card progress. Existing views count every non-canceled task. */
  taskProgress?: TaskProgress;
  /** list archived pages too (they're left out by default, shared/archive.ts) */
  showArchived?: boolean;
  /** custom ordering (page ids) when sortFieldId === 'custom' */
  customOrder?: string[];
  /** plugin-registered custom view name */
  customType?: string;
}

export type CollectionKind = 'normal' | 'journal' | 'dynamic';

export type SidebarDisplay = 'list' | 'none' | 'subpages' | 'created' | 'modified' | 'hidden';

export interface Collection extends EntityBase, Trashable {
  name: string;
  icon?: string | null;
  description?: string | null;
  itemName?: string | null;
  kind: CollectionKind;
  fields: Field[];
  views: View[];
  sidebar?: { display: SidebarDisplay; sortFieldId?: string; sortDir?: 'asc' | 'desc' } | null;
  /** query shown at the top of every page (with $currentpage etc.) */
  related?: string | null;
  /** CollectionPlugin source code */
  code?: string | null;
  css?: string | null;
  /** who last wrote `code` or `css` (written with them, so it names their author whatever else is edited since) */
  codeBy?: string | null;
  /** sidebar ordering */
  order: string;
  /** new pages start in document mode (no bullets) */
  docMode?: boolean | null;
  banner?: string | null;
  /** what a new page in this collection starts with, however it's created (+, board, table, palette, agents) */
  template?: CollectionTemplate | null;
}

/**
 * A new page's starting point. Property values may use `{{timezone}}` (the creating device's time zone).
 * Anything the creator passes explicitly wins over the template.
 */
export interface CollectionTemplate {
  props?: Record<string, unknown>;
  icon?: string | null;
  markdown?: string | null;
}

// ---------- Pages (records) ----------

export interface Page extends EntityBase, Trashable {
  /** Independent clocks keep a schedule edit from restoring an already published note. */
  agentNext?: { text: string; scheduledOnly: boolean } | null;
  agentMemory?: string | null;
  collectionId: ID;
  title: string;
  icon?: string | null;
  banner?: string | null;
  /** property values keyed by field id. Unknown keys are "carried-over" properties. */
  props: Record<string, unknown>;
  /** sub-page of */
  parentId?: ID | null;
  /** in the trash because this page (its parent or an ancestor) was trashed with its sub-pages; restoring that page offers to bring it back */
  trashedWith?: ID | null;
  /** journal pages: ISO date YYYY-MM-DD */
  journalDate?: string | null;
  /** journal pages: owning user id */
  journalUser?: string | null;
  /** hide bullets and render as a document instead of an outline */
  docMode?: boolean | null;
  pinned?: string | null;
  /** when it was archived (ms): out of every list of pages unless asked for, still reached by every link (shared/archive.ts) */
  archivedAt?: number | null;
  /** who archived it (user id, or `agent:<name>`) */
  archivedBy?: string | null;
}

// ---------- Blocks (lines) ----------

export type BlockType =
  | 'text'
  | 'heading'
  | 'task'
  | 'quote'
  | 'code'
  | 'divider'
  | 'image'
  | 'file'
  | 'artifact'
  | 'callout'
  | 'numbered';

export type TaskStatus =
  | 'todo'
  | 'done'
  | 'inprogress'
  | 'waiting'
  | 'billing'
  | 'important'
  | 'discuss'
  | 'alert'
  | 'starred'
  | 'canceled';

export interface Block extends EntityBase {
  pageId: ID;
  parentId: ID | null;
  order: string;
  text: string;
  type: BlockType;
  /** heading level 1..6 */
  level?: number | null;
  status?: TaskStatus | null;
  /** code language, callout style */
  lang?: string | null;
  collapsed?: boolean | null;
  /** image/file url */
  url?: string | null;
  /** HTML content for `artifact` blocks (rendered inside a sandboxed iframe) */
  html?: string | null;
  /** an image's natural size in pixels, recorded when it's uploaded, so its box is reserved before it loads
      (images from before this, or added by URL, have none) */
  w?: number | null;
  h?: number | null;
  /** when this task was last done or canceled (ms); null while open, unknown for tasks closed before it was recorded */
  closedAt?: number | null;
  /** stretches this task spent in progress, [start, end] in ms; end is null while it's still in progress */
  timeLog?: [number, number | null][] | null;
  /** journal page ids this task is scheduled on */
  scheduled?: ID[] | null;
  /** Adjacent headings sharing a group sit side by side. Width is the first column's percentage. */
  columns?: { group: ID; width?: number } | null;
  /** A built-in scene on the heading. Each device draws it in its own theme. */
  illustration?: 'auto' | import('./illustrations').SceneId | null;
  /** On headings, show a live count of tasks in the outline below this line. */
  taskProgress?: TaskProgress | null;
  /** free-form block properties (key:: value) */
  props?: Record<string, string> | null;
  /** a table's rows left out of what's drawn (shared/table-view.ts). The table itself still has them. */
  filter?: ColumnFilter[] | null;
}

// ---------- Plugins & settings ----------

export interface Plugin extends EntityBase {
  name: string;
  icon?: string | null;
  description?: string | null;
  code: string;
  css?: string | null;
  /** who last wrote `code` or `css`: the app runs a plugin's code for its author at once, and asks anyone else first */
  codeBy?: string | null;
  enabled: boolean;
  /** JSON config (plugin.json "custom" settings) */
  config?: Record<string, unknown> | null;
  source?: string | null;
  version?: string | null;
}

export interface Setting extends EntityBase {
  value: unknown;
}

/**
 * Which rows of a table are shown, by one of its columns. Columns have no ids while a table is one text, so it's the
 * one with this name, or of several the one nearest `at`.
 */
export interface ColumnFilter {
  head: string;
  at: number;
  /** only these values… */
  is?: string[];
  /** …or all but these */
  not?: string[];
  /** has these words */
  has?: string;
  /** numbers or dates (YYYY-MM-DD) in a range, ends included */
  min?: string;
  max?: string;
}

/**
 * The cell of a table a comment is on, found again by what it said around it (`findCell` in shared/cell-anchor.ts):
 * a table is one text, so a cell has no id of its own.
 */
export interface CellAnchor {
  /** the words of its row */
  row: string[];
  /** its column's name */
  head: string;
  /** where it was, row then column, and the size of the table then */
  at: [number, number];
  size: [number, number];
}

// ---------- Comments ----------

/**
 * A note beside the content, never in it: a line's text, its history and every query read the same with or
 * without comments. One entity per comment, so two replies written at once both survive the merge. The
 * comment that starts a thread says what it's about (a line, optionally some of its words, or the page);
 * replies only name their thread (shared/comments.ts).
 */
export interface Comment extends EntityBase {
  /** the page it was made on (a comment on a line follows the line if it moves; this is where it started) */
  pageId: ID;
  /** the line it's about; null for a comment on the page as a whole */
  blockId: ID | null;
  /** thread starts: the cell it's about, when the line is a table; without one it's about the whole table */
  cell?: CellAnchor | null;
  /** a reply: the comment that started its thread. Null on that comment. */
  threadId: ID | null;
  /** what it says, in the same inline syntax as a line */
  text: string;
  /** thread starts: the words of the line it's about, as they read when it was written (null: the whole line) */
  quote?: string | null;
  /** thread starts: where the quote began in the line's text, to tell two occurrences apart */
  at?: number | null;
  /** thread starts: a suggested replacement for the quote (or for the whole line), applied by Accept */
  suggest?: string | null;
  /** Whole-line suggestions only. The block text's field clock when proposed, absent on older comments. */
  suggestTextClock?: string;
  /** On the thread start only. An assignment never runs an agent or grants access. */
  assignee?: ID | null;
  /** when its author last changed what it says */
  editedAt?: number | null;
  /** thread starts: when and by whom it was resolved */
  resolvedAt?: number | null;
  resolvedBy?: string | null;
}

export type Entity = Collection | Page | Block | Plugin | Setting | Comment;

export interface EntityMap {
  collection: Collection;
  page: Page;
  block: Block;
  plugin: Plugin;
  setting: Setting;
  comment: Comment;
}

export interface Member {
  id: string;
  name: string;
  handle: string;
  email?: string;
  role: 'owner' | 'admin' | 'member' | 'reader';
  color?: string;
  isAgent?: boolean;
}

export interface Actor {
  id: string;
  name: string;
  isAgent?: boolean;
}

export const TASK_FLAGS: { status: TaskStatus; marker: string; label: string; query: string; color: string; icon: string }[] = [
  { status: 'todo', marker: ' ', label: 'To do', query: 'todo', color: 'var(--fg-3)', icon: '' },
  { status: 'inprogress', marker: '>', label: 'In progress', query: 'inprogress', color: '#2f80ed', icon: 'ti-player-play-filled' },
  { status: 'waiting', marker: '|', label: 'Blocked', query: 'waiting', color: '#9b51e0', icon: 'ti-player-pause-filled' },
  { status: 'billing', marker: '$', label: 'Cost/Money related', query: 'billing', color: '#219653', icon: 'ti-currency-dollar' },
  { status: 'important', marker: '!', label: 'Important/Urgent', query: 'important', color: '#eb5757', icon: 'ti-exclamation-mark' },
  { status: 'discuss', marker: '?', label: 'Question/Discuss', query: 'discuss', color: '#f2994a', icon: 'ti-question-mark' },
  { status: 'alert', marker: '^', label: 'Alert', query: 'alert', color: '#d0021b', icon: 'ti-alert-triangle-filled' },
  { status: 'starred', marker: '*', label: 'Starred', query: 'starred', color: '#e2b203', icon: 'ti-star-filled' },
  { status: 'done', marker: 'x', label: 'Done', query: 'done', color: 'var(--accent)', icon: 'ti-check' },
  { status: 'canceled', marker: 'c', label: 'Canceled', query: 'canceled', color: 'var(--fg-3)', icon: 'ti-x' },
];

export const flagByMarker = (m: string) => TASK_FLAGS.find((f) => f.marker === m.toLowerCase());
export const flagByStatus = (s: TaskStatus | null | undefined) => TASK_FLAGS.find((f) => f.status === s) ?? TASK_FLAGS[0];
