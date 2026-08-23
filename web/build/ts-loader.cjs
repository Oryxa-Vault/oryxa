const path = require('node:path')

/** TypeScript's transpile-only webpack bridge; `npm run typecheck` owns types. */
module.exports = function transpile(source) {
  const modules = process.env.ORYXA_NODE_MODULES
  const typescript = modules === undefined
    ? require('typescript')
    : require(path.join(modules, 'typescript'))
  const result = typescript.transpileModule(source, {
    fileName: this.resourcePath,
    compilerOptions: {
      target: typescript.ScriptTarget.ES2022,
      module: typescript.ModuleKind.ESNext,
      moduleResolution: typescript.ModuleResolutionKind.Bundler,
      jsx: typescript.JsxEmit.ReactJSX,
      isolatedModules: true,
      sourceMap: false,
    },
  })
  return result.outputText
}
