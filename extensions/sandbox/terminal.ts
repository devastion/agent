import { isRecord } from '@devastion/lib';

interface PiTerminalOutput {
  splitIncompleteAnsiSuffix(text: string): {
    complete: string;
    pending: string;
  };
  stripAnsi(text: string): string;
}

function isPiTerminalOutput(value: unknown): value is PiTerminalOutput {
  return (
    isRecord(value) &&
    typeof value['splitIncompleteAnsiSuffix'] === 'function' &&
    typeof value['stripAnsi'] === 'function'
  );
}

function isPiShellOutput(value: unknown): value is {
  sanitizeBinaryOutput(text: string): string;
} {
  return isRecord(value) && typeof value['sanitizeBinaryOutput'] === 'function';
}

/** Loads Pi's private helpers that clean shell output. */
export async function terminalOutput() {
  const pi = import.meta.resolve('@earendil-works/pi-coding-agent');
  const ansi: unknown = await import(new URL('./utils/ansi.js', pi).href);
  const shell: unknown = await import(new URL('./utils/shell.js', pi).href);
  if (!isPiTerminalOutput(ansi) || !isPiShellOutput(shell)) {
    throw new Error(
      'Pi shell output APIs changed. Review the sandbox redaction pipeline.',
    );
  }
  return {
    ...ansi,
    sanitize: (text: string) => shell.sanitizeBinaryOutput(text),
  };
}
