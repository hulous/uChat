const { FlatCompat } = require("@eslint/eslintrc");
const path = require("node:path");

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

module.exports = [
  {
    ignores: ["**/node_modules/**", "**/dist/**", "src/index.html"],
  },
  ...compat.config(require(path.join(__dirname, ".eslintrc.json"))),
];
