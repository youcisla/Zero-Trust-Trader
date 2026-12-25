// Node module hooks for `npm test` only (never used by the Next.js app).
//
// The app code uses bundler-style imports that plain Node cannot resolve:
//   import { x } from "./universe";      // no extension
//   import data from "./universe.json";  // no import attribute
// Next.js/Turbopack handle both. These hooks teach Node's type-stripping
// loader the same two tricks so unit tests can import the real lib code
// with zero new dependencies. Requires Node >= 22 (type stripping).

const SRC = new URL("../src/", import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  // Route handlers import "@/lib/x" and "next/server"; the bundler maps both.
  if (specifier.startsWith("@/"))
    return resolve(new URL(specifier.slice(2), SRC).href, { ...context, viaAlias: true }, nextResolve);
  if (/^next\/\w+$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
  if (specifier.endsWith(".json")) {
    const resolved = await nextResolve(specifier, context);
    return { ...resolved, importAttributes: { type: "json" } };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const isRelative = specifier.startsWith("./") || specifier.startsWith("../") ||
      context.viaAlias === true;
    const hasExtension = /\.[a-z]+$/i.test(specifier);
    if (isRelative && !hasExtension) {
      for (const candidate of [`${specifier}.ts`, `${specifier}.tsx`, `${specifier}/index.ts`]) {
        try {
          return await nextResolve(candidate, context);
        } catch {
          // try the next candidate
        }
      }
    }
    throw err;
  }
}
