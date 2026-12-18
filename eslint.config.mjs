import tseslint from "typescript-eslint";
import nextPlugin from "@next/eslint-plugin-next";
export default [
  {ignores:["**/node_modules/**","**/.next/**","**/dist/**","**/next-env.d.ts"]},
  ...tseslint.configs.recommended,
  {files:["apps/frontend/**/*.{ts,tsx}"],settings:{next:{rootDir:"apps/frontend/"}},plugins:{"@next/next":nextPlugin},rules:{...nextPlugin.configs.recommended.rules,...nextPlugin.configs["core-web-vitals"].rules}},
  {files:["**/*.ts","**/*.tsx"],rules:{
    "@typescript-eslint/no-unused-vars":["error",{argsIgnorePattern:"^_",varsIgnorePattern:"^_",caughtErrorsIgnorePattern:"^_",ignoreRestSiblings:true}],
    "no-empty":["error",{allowEmptyCatch:true}]
  }}
];
