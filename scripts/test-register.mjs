// Registers scripts/test-hooks.mjs. Used via:
//   node --import ./scripts/test-register.mjs --test scripts/*.test.ts
import { register } from "node:module";

register("./test-hooks.mjs", import.meta.url);
