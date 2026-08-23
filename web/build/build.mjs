import { createRequire } from 'node:module'
import { readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const externalModules = process.env.ORYXA_NODE_MODULES
const resolvePackage = (name) => externalModules === undefined
  ? require(name)
  : require(path.join(externalModules, name))
const webpack = resolvePackage('webpack')
const TerserPlugin = resolvePackage('terser-webpack-plugin')
const outputDir = path.join(webRoot, 'dist')

await rm(outputDir, { recursive: true, force: true })
await mkdir(outputDir, { recursive: true })

const compiler = webpack({
  mode: 'production',
  target: ['web', 'es2022'],
  entry: path.join(webRoot, 'src/main.tsx'),
  output: {
    path: outputDir,
    filename: 'app.js',
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.jsx', '.js'],
    modules: externalModules === undefined
      ? [path.join(webRoot, 'node_modules'), 'node_modules']
      : [externalModules, path.join(webRoot, 'node_modules'), 'node_modules'],
  },
  module: {
    rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(webRoot, 'build/ts-loader.cjs') }],
  },
  optimization: {
    minimize: true,
    minimizer: [new TerserPlugin({
      extractComments: false,
      terserOptions: { format: { comments: /@license|@preserve|^!/i } },
    })],
  },
  performance: { hints: false },
})

const stats = await new Promise((resolve, reject) => {
  compiler.run((error, result) => {
    compiler.close(() => {})
    if (error !== null) reject(error)
    else if (result?.hasErrors()) reject(new Error(result.toString({ colors: false, errors: true, warnings: true })))
    else resolve(result)
  })
})

const [template, css, javascript] = await Promise.all([
  readFile(path.join(webRoot, 'index.html'), 'utf8'),
  readFile(path.join(webRoot, 'src/styles.css'), 'utf8'),
  readFile(path.join(outputDir, 'app.js'), 'utf8'),
])
const html = template.replace(
  '    <script type="module" src="/src/main.tsx"></script>',
  () => `    <style>${css.replaceAll('</style', '<\\/style')}</style>\n    <script>${javascript.replaceAll('</script', '<\\/script')}</script>`,
)
await writeFile(path.join(outputDir, 'index.html'), html)
await rm(path.join(outputDir, 'app.js'))
process.stdout.write(`${stats.toString({ colors: true, assets: true, modules: false, chunks: false })}\n`)
