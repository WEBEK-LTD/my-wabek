// Lets `node --experimental-strip-types --test` run TypeScript unit tests of
// pure modules: resolves extensionless relative imports and the "@/" alias to
// .ts files. Usage: npm run test:commerce
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

const root = pathToFileURL(process.cwd() + '/').href
const hooks = `
const ROOT = ${JSON.stringify(root)};
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('@/')) spec = ROOT + spec.slice(2);
  try { return await next(spec, ctx); } catch (e) {
    if ((spec.startsWith('.') || spec.startsWith('file:')) && !/\\.[cm]?[jt]sx?$/.test(spec)) {
      for (const ext of ['.ts', '.tsx', '/index.ts']) { try { return await next(spec + ext, ctx); } catch {} }
    }
    throw e;
  }
}`
register('data:text/javascript,' + encodeURIComponent(hooks))
