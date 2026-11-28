// Run the built app and its local API: node server/src/main.ts [--port 4173] [--api-only]
// Requires Node 22.18 or later (built-in TypeScript type stripping). Binds to
// 127.0.0.1 only. Needs no configuration, keys or environment files.
import path from 'node:path'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DEFAULT_HOST, startServer } from './node.ts'

const args = process.argv.slice(2)
const portArg = args.indexOf('--port')
const port = portArg >= 0 ? Number(args[portArg + 1]) : 4173
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: node server/src/main.ts [--port <1-65535>] [--api-only]')
  process.exit(2)
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const apiOnly = args.includes('--api-only')
if (!apiOnly && !existsSync(path.join(root, 'index.html'))) {
  console.error('dist/ not found. Run "npm run build" first, or use --api-only.')
  process.exit(1)
}

const server = await startServer({ port, host: DEFAULT_HOST, ...(apiOnly ? {} : { staticRoot: root }) })
console.log(`TITAN running at http://${DEFAULT_HOST}:${port}/${apiOnly ? ' (API only)' : ''}`)

const stop = () => server.close(() => process.exit(0))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
