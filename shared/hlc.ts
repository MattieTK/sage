// Hybrid logical clock. Timestamps are fixed-width strings so they compare lexicographically:
//   <13-digit wall ms>-<4-digit base36 counter>-<node id>
const MAX_COUNTER = 36 ** 4 - 1;

export class HLC {
  private wall = 0;
  private counter = 0;
  /** how far this device's own clock is from the server's, once the server has said it's wrong */
  private skew = 0;
  constructor(public readonly node: string) {}

  /** the latest moment this clock has used or seen */
  get latest(): number {
    return this.wall;
  }

  private time() {
    return Date.now() + this.skew;
  }

  now(): string {
    const ms = this.time();
    if (ms > this.wall) {
      this.wall = ms;
      this.counter = 0;
    } else if (++this.counter > MAX_COUNTER) {
      // a fifth digit would sort before four: carry into the next millisecond instead
      this.wall++;
      this.counter = 0;
    }
    return HLC.format(this.wall, this.counter, this.node);
  }

  /** advance the local clock past a timestamp we received */
  observe(ts: string) {
    const { wall, counter } = HLC.parse(ts);
    const ms = this.time();
    const next = Math.max(this.wall, wall, ms);
    if (next === this.wall && next === wall) this.counter = Math.max(this.counter, counter) + 1;
    else if (next === this.wall) this.counter++;
    else if (next === wall) this.counter = counter + 1;
    else this.counter = 0;
    this.wall = next;
  }

  /**
   * Go back to the server's time: this device's clock is ahead, so what it wrote is dated in the future.
   * `after` is a timestamp later than anything the server has. Only safe along with re-dating what this device
   * wrote meanwhile (`Store.redate`): a new write must sort after the ones already here.
   */
  correct(serverNow: number, after: string) {
    this.skew = serverNow - Date.now();
    const { wall, counter } = HLC.parse(after);
    this.wall = wall;
    this.counter = counter;
  }

  static format(wall: number, counter: number, node: string) {
    return `${String(wall).padStart(13, '0')}-${counter.toString(36).padStart(4, '0')}-${node}`;
  }

  static parse(ts: string) {
    const [w, c] = ts.split('-');
    return { wall: Number(w), counter: parseInt(c, 36) };
  }
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function uid(len = 12): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[bytes[i] % 62];
  return s;
}
