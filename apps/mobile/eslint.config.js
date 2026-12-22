// ESLint flat config (ESLint 9) — migrated from the legacy .eslintrc.js in M1.2.
// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".expo/*", ".expo-verify-dist/*"],
  },
]);
