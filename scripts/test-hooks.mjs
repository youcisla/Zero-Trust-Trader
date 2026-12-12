// Node module hooks for `npm test` only (never used by the Next.js app).
//
// The app code uses bundler-style imports that plain Node cannot resolve:
//   import { x } from "./universe";      // no extension
//   import data from "./universe.json";  // no import attribute
// Next.js/Turbopack handle both. These hooks teach Node's type-stripping
// loader the same two tricks so unit tests can import the real lib code
// with zero new dependencies. Requires Node >= 22 (type stripping).

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith(".json")) {
    const resolved = await nextResolve(specifier, context);
    return { ...resolved, importAttributes: { type: "json" } };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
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
