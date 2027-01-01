// What type each synced field holds, in one place. Any member's device, an import, an agent's tool call or an
// older build can write a field, and one of the wrong type would throw in whatever reads it: for everyone in the
// workspace, on every start. So the store puts each value into its field's type as it takes it (shared/store.ts),
// wherever it came from. The result depends only on the value, so every copy still ends up the same.
//
// Fields this build doesn't know are left as they are: a newer build may have added them.
import type { Op } from './types';

type Shape = (v: unknown) => unknown;

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const orNull: (s: Shape) => Shape = (shape) => (v) => (v === null || v === undefined ? null : shape(v));
/** a number or a yes/no is kept as its words; anything else has no text to keep */
const text: Shape = (v) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
const words = orNull((v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? text(v) : null));
/** one of a set of names a newer build may have added to, so an unknown one is kept */
const oneWord = (usual: string): Shape => (v) => (typeof v === 'string' && v ? v : usual);
/** agents often send a number as its digits */
const numeric = (v: unknown) => (typeof v === 'string' && v.trim() ? Number(v) : v);
const number = orNull((v) => {
  const n = numeric(v);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
});
/** a heading is one of six: it's written as that many #s */
const level = orNull((v) => {
  const n = number(v) as number | null;
  return n === null ? null : Math.min(6, Math.max(1, Math.round(n)));
});
/** a time `Date` can hold, or everything that formats it throws */
const LATEST = 8.64e15;
const moment = orNull((v) => {
  const n = numeric(v);
  return typeof n === 'number' && Math.abs(n) <= LATEST ? n : null;
});
const map = orNull((v) => (record(v) ? v : null));
const props: Shape = (v) => (record(v) ? v : {});

/** a list with only the entries that fit, and the same list when they all do */
const list = (each: (v: unknown) => unknown): Shape => (v) => {
  if (!Array.isArray(v)) return [];
  const out = v.map(each).filter((x) => x !== undefined);
  return out.length === v.length && out.every((x, i) => x === v[i]) ? v : out;
};
const strings = list((v) => (typeof v === 'string' ? v : undefined));

/** a record with an id, its named parts put in shape; unchanged when they already are */
const part = (shapes: Record<string, Shape>) => (v: unknown): unknown => {
  if (!record(v) || typeof v.id !== 'string') return undefined;
  let out = v;
  for (const [key, shape] of Object.entries(shapes)) {
    if (!(key in v) && key !== 'label' && key !== 'type') continue;
    const next = shape(v[key]);
    if (next !== v[key]) out = { ...out, [key]: next };
  }
  return out;
};
const optional = (shape: Shape): Shape => (v) => (v === undefined || v === null ? v : shape(v));
const maybeWords = optional((v) => words(v) ?? undefined);

const fields = list(part({
  label: text, type: text, icon: maybeWords, formula: maybeWords, filterCollection: maybeWords, numberFormat: maybeWords,
  choices: optional(list(part({ label: text, color: maybeWords }))),
}));
const views = list(part({
  label: text, type: text, icon: maybeWords, query: maybeWords, sortFieldId: maybeWords, groupFieldId: maybeWords,
  dateFieldId: maybeWords, coverFieldId: maybeWords, customType: maybeWords,
  fieldIds: optional(strings), foldedGroups: optional(strings), sources: optional(strings), customOrder: optional(strings),
}));
const template = orNull((v) => {
  if (!record(v)) return null;
  let out = v;
  for (const [key, shape] of [['markdown', words], ['icon', words], ['props', map]] as const) {
    if (key in v && shape(v[key]) !== v[key]) out = { ...out, [key]: shape(v[key]) };
  }
  return out;
});

const filters = orNull((v) => {
  const out = list((f) => (record(f) && typeof f.head === 'string' && [f.is, f.not].every((x) => x === undefined || (Array.isArray(x) && x.every((y) => typeof y === 'string'))) && [f.has, f.min, f.max].every((x) => x === undefined || typeof x === 'string') ? f : undefined))(v) as unknown[];
  return out.length ? out : null;
});
const size = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const cell = orNull((v) => (record(v) && Array.isArray(v.row) && v.row.every((x) => typeof x === 'string') && typeof v.head === 'string' && size(v.at) && size(v.size) ? v : null));

const every = { createdAt: moment, updatedAt: moment, createdBy: words, updatedBy: words };
const trash = { trashedAt: moment, trashedBy: words };

const SHAPES: Record<string, Record<string, Shape>> = {
  collection: {
    ...every, ...trash, name: text, icon: words, description: words, itemName: words, kind: oneWord('normal'), fields, views, sidebar: map,
    related: words, code: words, css: words, codeBy: words, order: text, banner: words, template,
  },
  page: {
    ...every, ...trash, collectionId: text, title: text, icon: words, banner: words, props, parentId: words, trashedWith: words,
    journalDate: words, journalUser: words, archivedAt: moment, archivedBy: words, agentNext: map, agentMemory: words,
  },
  block: {
    ...every, pageId: text, parentId: words, order: text, text, type: oneWord('text'), level, status: orNull((v) => (typeof v === 'string' ? v : null)), lang: words, url: words,
    html: words, w: number, h: number, closedAt: moment, timeLog: orNull(list((v) => (Array.isArray(v) ? v : undefined))),
    scheduled: orNull(strings), columns: map, illustration: words, taskProgress: words, props: map, filter: filters,
  },
  plugin: {
    ...every, name: text, icon: words, description: words, code: text, css: words, codeBy: words, config: map, source: words, version: words,
  },
  setting: every,
  comment: {
    ...every, pageId: text, blockId: words, cell, threadId: words, text, quote: words, at: number, suggest: words, suggestTextClock: maybeWords,
    assignee: words, editedAt: moment, resolvedAt: moment, resolvedBy: words,
  },
};

/** settings read as something other than what a plugin or a form put there */
const SETTINGS: Record<string, Shape> = { pins: orNull(strings), defaultCollection: words, customCss: orNull((v) => (typeof v === 'string' ? v : null)) };

/** a field's value in the type its readers expect: the value itself when it already is */
export function shaped(kind: string, id: string, field: string, value: unknown): unknown {
  if (kind === 'setting' && field === 'value') return Object.hasOwn(SETTINGS, id) ? SETTINGS[id](value) : value;
  const kinds = Object.hasOwn(SHAPES, kind) ? SHAPES[kind] : undefined;
  return kinds && Object.hasOwn(kinds, field) ? kinds[field](value) : value;
}

/** a write with every value in shape: the same fields object when they all are */
export function shapedFields(kind: string, id: string, f: Record<string, unknown>): Record<string, unknown> {
  let out = f;
  for (const field of Object.keys(f)) {
    const value = shaped(kind, id, field, f[field]);
    if (value !== f[field]) out = { ...out, [field]: value };
  }
  return out;
}

export const shapedOp = (op: Op): Op => {
  const f = shapedFields(op.k, op.id, op.f);
  return f === op.f ? op : { ...op, f };
};

/**
 * What an entity reads as before a field has arrived: a write can come in ahead of the one that made the entity, or
 * name only some of its fields. These have no clock, so they're never stored or sent, and any real value wins.
 */
const BLANK: Record<string, () => Record<string, unknown>> = {
  collection: () => ({ name: '', kind: 'normal', fields: [], views: [], order: '' }),
  page: () => ({ title: '', props: {} }),
  block: () => ({ text: '', type: 'text', order: '' }),
  plugin: () => ({ name: '', code: '' }),
  comment: () => ({ text: '' }),
};
export const blank = (kind: string): Record<string, unknown> => (Object.hasOwn(BLANK, kind) ? BLANK[kind]() : {});
