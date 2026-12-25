import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from 'quickjs-emscripten-core';
import type { Program } from './author';

const signatures = { build: 'input,serial,pattern', decode: 'rows', validate: 'rows' };
let modulePromise: ReturnType<typeof newQuickJSWASMModuleFromVariant> | undefined;

// Never run generated source in Node. Every call receives a fresh QuickJS realm,
// no host bindings or module loader, and only its own JSON arguments.
export async function isolate(program: Program) {
  const engine = await (modulePromise ??= newQuickJSWASMModuleFromVariant(variant));
  return (op: keyof typeof signatures, ...args: unknown[]): unknown => {
    const encoded = JSON.stringify(JSON.stringify(args));
    if (encoded.length > 512000) throw Error('Skill input too large.');
    const code =
      '"use strict"; Date=undefined; Math.random=undefined; JSON.stringify((function(' +
      signatures[op] +
      '){\n' +
      program[op] +
      '\n})(...JSON.parse(' +
      encoded +
      ')),(_,v)=>{if(typeof v==="number"&&!Number.isFinite(v)) throw Error("Non-finite number");return v;})';
    let out: unknown;
    try {
      out = engine.evalCode(code, {
        memoryLimitBytes: 12 * 1024 * 1024,
        maxStackSizeBytes: 256 * 1024,
        shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 100),
      });
    } catch (error) {
      const detail = (error as { message?: unknown })?.message;
      const message = typeof detail === 'string' ? detail : 'Skill rejected input';
      throw Error(op + ': ' + message.slice(0, 180));
    }
    if (typeof out !== 'string' || out.length > 512000) throw Error(op + ' must return bounded JSON.');
    return JSON.parse(out);
  };
}
export type Runner = Awaited<ReturnType<typeof isolate>>;
