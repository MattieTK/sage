// The block editor that has focus, for controls outside it (the touch editing bar) that act on the
// line being edited without taking focus away from it.
import { Observable } from '../../client/observable';
import type { Block } from '../../../shared/types';

export interface ActiveEditor {
  /** outliner instance the block is edited in */
  key: string;
  block(): Block;
  /** caret position in visible characters from the start of the line */
  caret(): number;
  /** type `text` at the caret, as if typed (menus such as [[ and # open as they would from the keyboard) */
  type(text: string): void;
  format(style: 'bold' | 'italic' | 'code' | 'highlight'): void;
}

export const activeEditor = new Observable<ActiveEditor | null>(null);

export const typeaheadVisible = new Observable(false);
