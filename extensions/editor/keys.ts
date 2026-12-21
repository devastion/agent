import { decodePrintableKey, parseKey } from '@earendil-works/pi-tui';
import type { Shape } from './text.ts';

export type Operator = 'd' | 'c' | 'y' | 'gu' | 'gU' | '>' | '<' | '=';
export type Command = {
  key: string;
  count: number;
  counted: boolean;
  register: string;
  operator?: Operator;
  argument?: string;
  object?: 'a' | 'i';
};

const isOperator = (key: string): key is Operator =>
  key === 'd' ||
  key === 'c' ||
  key === 'y' ||
  key === '>' ||
  key === '<' ||
  key === '=';
const limit = 9999;

export class Keys {
  #count = 0;
  #operator: Operator | undefined;
  #operatorCount = 0;
  #register = '"';
  #prefix = '';

  get shortcut() {
    return this.#prefix === 'g' && !this.#operator;
  }

  get pending() {
    return Boolean(
      this.#count || this.#operator || this.#prefix || this.#register !== '"',
    );
  }

  reset() {
    this.#count = this.#operatorCount = 0;
    this.#operator = undefined;
    this.#register = '"';
    this.#prefix = '';
  }

  startCase(operator: 'gu' | 'gU') {
    this.#operator = operator;
    this.#operatorCount = this.#count;
    this.#count = 0;
    this.#prefix = '';
  }

  feed(key: string, visual = false): Command | undefined {
    const prefix = this.#prefix;
    if (prefix === '"') {
      if (/^[A-Za-z+"]$/u.test(key)) {
        this.#register = key;
        this.#prefix = '';
      } else {
        this.reset();
      }
      return undefined;
    }
    if (!prefix) {
      if (/^[0-9]$/u.test(key) && (this.#count || key !== '0')) {
        this.#count = Math.min(limit, this.#count * 10 + Number(key));
        return undefined;
      }
      if (isOperator(key) && !this.#operator && !visual) {
        this.#operator = key;
        this.#operatorCount = this.#count;
        this.#count = 0;
        return undefined;
      }
      if (
        [
          'g',
          'f',
          'F',
          't',
          'T',
          'r',
          '"',
          'm',
          "'",
          '`',
          'z',
          '[',
          ']',
        ].includes(key) ||
        ((visual || this.#operator) && (key === 'a' || key === 'i'))
      ) {
        this.#prefix = key;
        return undefined;
      }
    }
    if (prefix === 'g' && (key === 'u' || key === 'U')) {
      this.startCase(key === 'u' ? 'gu' : 'gU');
      return undefined;
    }
    const command: Command = {
      key,
      count: Math.min(limit, (this.#count || 1) * (this.#operatorCount || 1)),
      counted: Boolean(this.#count || this.#operatorCount),
      register: this.#register,
    };
    if (this.#operator) {
      command.operator = this.#operator;
    }
    if (prefix === 'a' || prefix === 'i') {
      command.object = prefix;
    } else if (['f', 'F', 't', 'T', 'r', 'm', "'", '`'].includes(prefix)) {
      command.key = prefix;
      command.argument = key;
    } else if (prefix) {
      command.key = prefix + key;
    }
    this.reset();
    return command;
  }
}

export type Register = { shape: Shape; parts: Array<string> };

export class Registers {
  #values = new Map<string, Register>();

  clear() {
    this.#values.clear();
  }

  read(name = '"') {
    return this.#values.get(name.toLowerCase());
  }

  write(value: Register, name = '"') {
    if (name === '+') {
      return;
    }
    const key = name.toLowerCase();
    const previous = name !== key ? this.#values.get(key) : undefined;
    let next = value;
    if (previous) {
      if (value.shape === 'line' || previous.shape === 'line') {
        next = {
          shape: 'line',
          parts: [
            [...previous.parts, ...value.parts]
              .map((part) => part.replace(/\n$/u, ''))
              .join('\n'),
          ],
        };
      } else if (value.shape === 'block' && previous.shape === 'block') {
        next = {
          shape: 'block',
          parts: Array.from(
            { length: Math.max(previous.parts.length, value.parts.length) },
            (_, index) =>
              (previous.parts[index] ?? '') + (value.parts[index] ?? ''),
          ),
        };
      } else {
        next = {
          shape: 'char',
          parts: [previous.parts.join('\n') + value.parts.join('\n')],
        };
      }
    }
    this.#values.set(key, next);
    this.#values.set('"', next);
  }
}

export function printable(data: string) {
  return (
    decodePrintableKey(data) ??
    (/[^\p{Cc}]/u.test(data) && !/\p{Cc}/u.test(data) ? data : undefined)
  );
}

export function modalKey(data: string) {
  const key = printable(data) ?? parseKey(data) ?? '';
  if (key === 'left' || key === 'right' || key === 'up' || key === 'down') {
    return { left: 'h', right: 'l', up: 'k', down: 'j' }[key];
  }
  return key;
}
