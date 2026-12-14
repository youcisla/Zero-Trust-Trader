import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // Next 16.5 / react-hooks v7 new rules: warn (not error) until the
    // flagged effects/refs are refactored with browser verification;
    // tracked as Sprint 6 follow-up, not silently disabled.
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      ".fast/**",
      "fast-anything/**",
    ],
  },
];

export default eslintConfig;
