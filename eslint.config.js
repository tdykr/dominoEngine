import js from "@eslint/js";
import tseslint from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist/**", "output/**", "playwright-report/**", "test-results/**", ".tools/**"] },
  { files: ["**/*.{js,ts,tsx}"], extends: [js.configs.recommended, ...tseslint.configs.recommended] },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": hooks },
    rules: hooks.configs.recommended.rules,
  },
);
