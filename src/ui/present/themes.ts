// What a deck can be dressed and shaped with: the built-in themes, and what plugins add (themes, layouts
// for a slide, and functions that reshape a deck before it's shown). The presenter reads these; the plugin
// host writes them (this.slides in the SDK).
import type { Deck, Slide } from '../../../shared/slides';
import { Observable } from '../../client/observable';

export interface DeckTheme {
  id: string;
  name: string;
  /** light or dark, for the swatch and for anything that must pick an image or a colour to suit */
  appearance?: 'light' | 'dark';
  /** custom properties set on the deck (--dk-bg, --dk-fg, --dk-dim, --dk-accent, --dk-line, --dk-code-bg, --dk-font, --dk-title-font, --dk-title-weight) */
  vars?: Record<string, string>;
  /** the plugin that added it */
  owner?: string;
}

/** `auto` follows the app's own theme, so a deck looks like the notes it came from, in any of them */
export const BUILTIN_THEMES: DeckTheme[] = [
  { id: 'auto', name: 'Sage' },
  { id: 'ink', name: 'Ink', appearance: 'dark' },
  { id: 'paper', name: 'Paper', appearance: 'light' },
  { id: 'signal', name: 'Signal', appearance: 'dark' },
];

export const pluginThemes = new Observable<DeckTheme[]>([]);

export const allThemes = () => [...BUILTIN_THEMES, ...pluginThemes.get()];

/** the theme a deck asks for, or the default when it's gone (a plugin switched off, a deck made elsewhere) */
export const themeOf = (id: string): DeckTheme => allThemes().find((t) => t.id === id) ?? BUILTIN_THEMES[0];

/** what a plugin's layout is given to draw one slide */
export interface LayoutContext {
  slide: Slide;
  deck: Deck;
  /** the slide's place in the deck, from 0 */
  index: number;
  /** how many of its lines are revealed */
  step: number;
  /** true where the slide is shown to an audience, false in thumbnails, the speaker's preview and print */
  live: boolean;
}

export type LayoutRender = (el: HTMLElement, ctx: LayoutContext) => void | (() => void);

export const pluginLayouts = new Observable<{ version: number; map: Map<string, { owner: string; render: LayoutRender }> }>({ version: 0, map: new Map() });

export type DeckShaper = (deck: Deck) => Deck | void;

export const deckShapers = new Observable<{ version: number; list: { owner: string; fn: DeckShaper }[] }>({ version: 0, list: [] });
