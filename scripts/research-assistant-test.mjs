import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import esbuild from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outfile = path.join(root, '.tmp-vault-test', 'research-assistant-selftest.mjs')
await esbuild.build({
  entryPoints: [path.join(root, 'scripts', 'research-assistant-selftest.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  alias: { '@': './src' },
  absWorkingDir: root,
  outfile,
  logLevel: 'warning',
  plugins: [{
    name: 'pdf-worker-url',
    setup(build) {
      build.onResolve({ filter: /\?url$/ }, (args) => ({ path: fileURLToPath(import.meta.resolve(args.path.replace(/\?url$/, ''))), namespace: 'pdf-worker-url' }))
      build.onLoad({ filter: /.*/, namespace: 'pdf-worker-url' }, (args) => ({ contents: `export default ${JSON.stringify(pathToFileURL(args.path).href)}`, loader: 'js' }))
    },
  }],
})
const result = spawnSync(process.execPath, [outfile], { cwd: root, stdio: 'inherit' })
process.exit(result.status ?? 1)
