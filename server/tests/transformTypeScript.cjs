const { transformSync } = require("esbuild");

module.exports = {
  process(source, filename) {
    return transformSync(source, {
      sourcefile: filename,
      loader: "ts",
      target: "es2022",
      format: "esm",
      sourcemap: "inline",
    });
  },
};
