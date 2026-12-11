// Test-only: lib/auth.ts imports the NextApiRequest / NextApiResponse TYPES
// with a value import from 'next', which type stripping cannot elide. Resolve
// 'next' to a stub exposing those names. Use together with the TS loader:
//   node --experimental-strip-types --import ./scripts/ts-test-loader.mjs \
//        --import ./tests/governance/next-stub.mjs --test tests/governance/*.test.ts
import { register } from 'node:module'
const stub = 'data:text/javascript,' + encodeURIComponent('export const NextApiRequest = undefined; export const NextApiResponse = undefined; export default {};')
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'next') return { url: ${JSON.stringify(stub)}, shortCircuit: true };
  return next(spec, ctx);
}`))
