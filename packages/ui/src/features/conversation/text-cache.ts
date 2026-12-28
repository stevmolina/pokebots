/** What was made from a text, by that text. Keeps the newest entries, within a count and a character budget. */
export class TextCache<T> {
  readonly #entries = new Map<string, T>();
  readonly #limit: number;
  readonly #characterLimit: number;
  #characters = 0;

  constructor(limit: number, characterLimit: number) {
    this.#limit = limit;
    this.#characterLimit = characterLimit;
  }

  get(text: string): T | undefined {
    return this.#entries.get(text);
  }

  set(text: string, value: T): void {
    if (text.length > this.#characterLimit || this.#entries.has(text)) return;
    this.#entries.set(text, value);
    this.#characters += text.length;
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#limit && this.#characters <= this.#characterLimit) break;
      this.#entries.delete(oldest);
      this.#characters -= oldest.length;
    }
  }
}
