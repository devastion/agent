import { execFile, spawn } from 'node:child_process';

import { getNativeClipboard } from '@earendil-works/pi-tui';

import { cleanText } from '@devastion/lib/ui';
import type { Register } from './keys.ts';

const limit = 1024 * 1024;
const timeout = 1500;
const unavailable = 'Local text clipboard unavailable.';

export function sourceText(value: string) {
  return cleanText(value);
}

export function plainText(value: string) {
  return sourceText(value).replaceAll('\t', '    ');
}

function command(write: boolean): [string, Array<string>] | undefined {
  if (process.platform === 'darwin') {
    return [write ? 'pbcopy' : 'pbpaste', []];
  }
  if (process.env['WAYLAND_DISPLAY']) {
    return write
      ? ['wl-copy', ['-t', 'text/plain']]
      : ['wl-paste', ['--no-newline', '--type', 'text']];
  }
  if (process.env['DISPLAY']) {
    return ['xclip', ['-selection', 'clipboard', write ? '-in' : '-out']];
  }
  return undefined;
}

function readCommand(
  [program, args]: [string, Array<string>],
  signal: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      program,
      args,
      { signal, killSignal: 'SIGKILL', maxBuffer: limit },
      (error, stdout) => {
        if (error) {
          reject(new Error(error.message, { cause: error }));
        } else {
          resolve(stdout);
        }
      },
    );
    child.stdin?.on('error', reject);
    child.stdin?.end();
  });
}

function writeCommand(
  [program, args]: [string, Array<string>],
  signal: AbortSignal,
  input: string,
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, {
      signal,
      killSignal: 'SIGKILL',
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(unavailable));
      }
    });
    child.stdin.on('error', reject);
    child.stdin.end(input);
  });
}

async function bounded<T>(promise: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const expired = () => reject(new Error(unavailable));
    signal.addEventListener('abort', expired, { once: true });
    void promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', expired));
  });
}

export function clipboard(
  notify: (message: string) => void,
  mask: (text: string) => string = (text) => text,
  lifetime?: AbortSignal,
) {
  function deadline() {
    const signal = AbortSignal.timeout(timeout);
    return lifetime ? AbortSignal.any([signal, lifetime]) : signal;
  }
  function warn() {
    if (!lifetime?.aborted) {
      notify(unavailable);
    }
  }
  return {
    async read(): Promise<Register | undefined> {
      try {
        const signal = deadline();
        signal.throwIfAborted();
        const local = command(false);
        const readNative = async () => {
          signal.throwIfAborted();
          return getNativeClipboard()?.getText();
        };
        const value = await bounded(
          local ? readCommand(local, signal).catch(readNative) : readNative(),
          signal,
        );
        if (
          value === undefined ||
          (value && Buffer.byteLength(value) > limit)
        ) {
          throw new Error(unavailable);
        }
        if (value) {
          const text = mask(plainText(mask(value)));
          if (Buffer.byteLength(text) > limit) {
            throw new Error(unavailable);
          }
          if (text) {
            return { shape: 'char', parts: [text] };
          }
        }
      } catch {
        warn();
      }
      return undefined;
    },
    async write(register: Register) {
      const raw =
        register.parts.join('\n') + (register.shape === 'line' ? '\n' : '');
      try {
        const signal = deadline();
        signal.throwIfAborted();
        if (Buffer.byteLength(raw) > limit) {
          throw new Error(unavailable);
        }
        const value = mask(
          mask(raw).split('\r\n').map(sourceText).join('\r\n'),
        );
        if (Buffer.byteLength(value) > limit) {
          throw new Error(unavailable);
        }
        const local = command(true);
        if (local) {
          await bounded(writeCommand(local, signal, value), signal);
        } else {
          const native = getNativeClipboard();
          if (!native?.setText) {
            throw new Error(unavailable);
          }
          await bounded(native.setText(value), signal);
        }
        return true;
      } catch {
        warn();
        return false;
      }
    },
  };
}

export type Clipboard = ReturnType<typeof clipboard>;
