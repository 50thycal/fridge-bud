// Load TypeScript modules from src/ in tests without a bundler: transpile to
// CommonJS and resolve relative and "@/" imports between them. Each call to
// createLoader gets its own module instances and globals, so a test can run
// two independent "phones".
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

export function createLoader(globals = {}) {
  const cache = new Map();
  const context = vm.createContext({ console, ...globals });
  const load = file => {
    if (cache.has(file)) return cache.get(file).exports;
    if (file.endsWith('.json')) return JSON.parse(fs.readFileSync(file, 'utf8'));
    const mod = { exports: {} };
    cache.set(file, mod);
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const require = spec => {
      const base = spec.startsWith('@/') ? path.join('src', spec.slice(2)) : path.join(path.dirname(file), spec);
      const resolved = [base, `${base}.ts`, `${base}.tsx`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!resolved) throw new Error(`Cannot resolve ${spec} from ${file}`);
      return load(resolved);
    };
    const wrapper = vm.runInContext(`(function (module, exports, require) {\n${js}\n})`, context, { filename: file });
    wrapper(mod, mod.exports, require);
    return mod.exports;
  };
  return load;
}

export function loadModule(entry, globals) {
  return createLoader(globals)(entry);
}

// Values created inside a vm context have a different Array prototype.
export const plain = value => JSON.parse(JSON.stringify(value));
