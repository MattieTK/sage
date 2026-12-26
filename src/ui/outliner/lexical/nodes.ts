// Lexical inline nodes for Sage's block syntax. Each node is an atomic "token" text node that
// renders like the static view and serializes back to markdown (see bridge.ts).
import { TextNode, type EditorConfig, type LexicalNode, type NodeKey, type SerializedTextNode, type Spread } from 'lexical';
import { dateClass } from '../tokens';
import { tagMarkdown } from '../../../../shared/inline';
import type { Chip } from '../chips';

type Ser<T> = Spread<T, SerializedTextNode>;

abstract class TokenNode extends TextNode {
  isTextEntity(): true {
    return true;
  }
  canInsertTextBefore() {
    return false;
  }
  canInsertTextAfter() {
    return false;
  }
  updateDOM(prev: this) {
    return prev.__format !== this.__format;
  }
  abstract toMarkdown(): string;
  /** what the chip points to, opened when it's clicked (chips.ts) */
  abstract chip(): Chip;
}

// ---------- [[Page]] ----------
/** the classes a page link's chip takes (live, in the trash, missing); set by the reading view (Inline.tsx),
    which knows the store, so both modes draw a link the same way */
export const pageLinkClass = { of: (_title: string) => 'page-ref' };

export class PageLinkNode extends TokenNode {
  __title: string;
  __alias: string | null;
  static getType() {
    return 'pagelink';
  }
  static clone(n: PageLinkNode) {
    return new PageLinkNode(n.__title, n.__alias, n.__key);
  }
  constructor(title: string, alias: string | null = null, key?: NodeKey) {
    super(alias ?? title, key);
    this.__title = title;
    this.__alias = alias;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add(...pageLinkClass.of(this.__title).split(' '));
    el.dataset.title = this.__title;
    el.dataset.preview = 'title:' + this.__title;
    return el;
  }
  static importJSON(s: Ser<{ title: string; alias: string | null }>) {
    return $createPageLinkNode(s.title, s.alias);
  }
  exportJSON(): Ser<{ title: string; alias: string | null }> {
    return { ...super.exportJSON(), title: this.__title, alias: this.__alias, type: 'pagelink', version: 1 };
  }
  toMarkdown() {
    return this.__alias ? `[[${this.__title}|${this.__alias}]]` : `[[${this.__title}]]`;
  }
  chip(): Chip {
    return { t: 'page', title: this.__title };
  }
}
export const $createPageLinkNode = (title: string, alias: string | null = null) => new PageLinkNode(title, alias).setMode('token');

// ---------- #tag ----------
export class TagNode extends TokenNode {
  __tag: string;
  static getType() {
    return 'tag';
  }
  static clone(n: TagNode) {
    return new TagNode(n.__tag, n.__key);
  }
  constructor(tag: string, key?: NodeKey) {
    super('#' + tag, key);
    this.__tag = tag;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add('tag');
    el.dataset.preview = 'tag:' + this.__tag;
    return el;
  }
  static importJSON(s: Ser<{ tag: string }>) {
    return $createTagNode(s.tag);
  }
  exportJSON(): Ser<{ tag: string }> {
    return { ...super.exportJSON(), tag: this.__tag, type: 'tag', version: 1 };
  }
  toMarkdown() {
    return tagMarkdown(this.__tag);
  }
  chip(): Chip {
    return { t: 'tag', v: this.__tag };
  }
}
export const $createTagNode = (tag: string) => new TagNode(tag).setMode('token');

// ---------- @2026-10-27 ----------
export class DateNode extends TokenNode {
  __date: string;
  __time: string | null;
  static getType() {
    return 'date';
  }
  static clone(n: DateNode) {
    return new DateNode(n.__date, n.__time, n.__label, n.__key);
  }
  __label: string;
  constructor(date: string, time: string | null, label: string, key?: NodeKey) {
    super(label, key);
    this.__date = date;
    this.__time = time;
    this.__label = label;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add(...dateClass(this.__date).split(' '));
    el.title = this.__date;
    el.dataset.preview = 'date:' + this.__date;
    return el;
  }
  static importJSON(s: Ser<{ date: string; time: string | null; label: string }>) {
    return $createDateNode(s.date, s.time, s.label);
  }
  exportJSON(): Ser<{ date: string; time: string | null; label: string }> {
    return { ...super.exportJSON(), date: this.__date, time: this.__time, label: this.__label, type: 'date', version: 1 };
  }
  toMarkdown() {
    return `@${this.__date}${this.__time ? 'T' + this.__time : ''}`;
  }
  chip(): Chip {
    return { t: 'date', v: this.__date, time: this.__time };
  }
}
export const $createDateNode = (date: string, time: string | null, label: string) => new DateNode(date, time, label).setMode('token');

// ---------- @handle ----------
export class MentionNode extends TokenNode {
  __handle: string;
  static getType() {
    return 'mention';
  }
  static clone(n: MentionNode) {
    return new MentionNode(n.__handle, n.__text, n.__key);
  }
  constructor(handle: string, label: string, key?: NodeKey) {
    super(label, key);
    this.__handle = handle;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add('mention');
    return el;
  }
  static importJSON(s: Ser<{ handle: string }>) {
    return $createMentionNode(s.handle, s.text);
  }
  exportJSON(): Ser<{ handle: string }> {
    return { ...super.exportJSON(), handle: this.__handle, type: 'mention', version: 1 };
  }
  toMarkdown() {
    return '@' + this.__handle;
  }
  chip(): Chip {
    return { t: 'mention', v: this.__handle };
  }
}
export const $createMentionNode = (handle: string, label: string) => new MentionNode(handle, label).setMode('token');

// ---------- ((blockId)) ----------
export class BlockRefNode extends TokenNode {
  __ref: string;
  static getType() {
    return 'blockref';
  }
  static clone(n: BlockRefNode) {
    return new BlockRefNode(n.__ref, n.__text, n.__key);
  }
  constructor(ref: string, label: string, key?: NodeKey) {
    super(label || '((empty block))', key);
    this.__ref = ref;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add('block-ref');
    el.dataset.preview = 'ref:' + this.__ref;
    return el;
  }
  static importJSON(s: Ser<{ ref: string }>) {
    return $createBlockRefNode(s.ref, s.text);
  }
  exportJSON(): Ser<{ ref: string }> {
    return { ...super.exportJSON(), ref: this.__ref, type: 'blockref', version: 1 };
  }
  toMarkdown() {
    return `((${this.__ref}))`;
  }
  chip(): Chip {
    return { t: 'ref', id: this.__ref };
  }
}
export const $createBlockRefNode = (ref: string, label: string) => new BlockRefNode(ref, label).setMode('token');

// ---------- [label](url) ----------
export class ExtLinkNode extends TokenNode {
  __href: string;
  __bare: boolean;
  static getType() {
    return 'extlink';
  }
  static clone(n: ExtLinkNode) {
    return new ExtLinkNode(n.__href, n.__text, n.__bare, n.__key);
  }
  constructor(href: string, label: string, bare = false, key?: NodeKey) {
    super(label, key);
    this.__href = href;
    this.__bare = bare;
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add('ext-link');
    el.title = this.__href;
    return el;
  }
  static importJSON(s: Ser<{ href: string; bare: boolean }>) {
    return $createExtLinkNode(s.href, s.text, s.bare);
  }
  exportJSON(): Ser<{ href: string; bare: boolean }> {
    return { ...super.exportJSON(), href: this.__href, bare: this.__bare, type: 'extlink', version: 1 };
  }
  toMarkdown() {
    return this.__bare && this.__text === this.__href ? this.__href : `[${this.__text}](${this.__href})`;
  }
  chip(): Chip {
    return { t: 'link', href: this.__href };
  }
}
export const $createExtLinkNode = (href: string, label: string, bare = false) => new ExtLinkNode(href, label, bare).setMode('token');

export const TOKEN_NODES = [PageLinkNode, TagNode, DateNode, MentionNode, BlockRefNode, ExtLinkNode];

export function $isTokenNode(n: LexicalNode | null | undefined): n is TokenNode {
  return n instanceof TokenNode;
}
