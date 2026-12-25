import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // Next 16.5 / react-hooks v7 new rules: warn (not error) until the
    // flagged effects/refs are refactored with browser verification;
    // tracked as Sprint 6 follow-up, not silently disabled.
    files: ["**/*.{js,jsx,ts,tsx,mjs,mts,cts}"],
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
    },
  },
  {
    // The legacy dashboard test runs directly in Node's CommonJS loader.
    files: ["dashboard/tests/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    ignores: [
      "node_modules/**",
      "dashboard/web/vendor/*.min.js",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      ".fast/**",
      "fast-anything/**",
      // Local, gitignored folders: without these `npm run lint`, and so
      // `npm run ship`, fails on any machine that has a Python venv.
      ".venv/**",
      ".remember/**",
      "x_research/**",
    ],
  },
];

export default eslintConfig;
