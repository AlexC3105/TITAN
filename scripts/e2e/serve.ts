// Browser-check server: the built app plus the local API, with upstreams that
// are either real (--mode live), recorded fixtures (--mode fixtures) or all
// failing (--mode failing). Test-only. Binds to 127.0.0.1.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from '../../server/src/node.ts'
import { createDeps } from '../../server/src/handler.ts'
import { ALL_FEEDS, recordedUpstreams } from '../../test/recordedUpstreams.ts'
import { ollamaDouble } from '../../test/ollamaDouble.ts'
import { installNetworkGuard } from '../../test/networkGuard.ts'

const args = process.argv.slice(2)
const port = Number(args[args.indexOf('--port') + 1])
const mode = args[args.indexOf('--mode') + 1] ?? 'fixtures'
// Recorded and failing modes: the server process cannot reach Ollama or any non-loopback host.
if (mode !== 'live') installNetworkGuard()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')

const upstream =
  mode === 'live' ? undefined : mode === 'failing' ? recordedUpstreams(ALL_FEEDS) : recordedUpstreams()
// Live mode uses the real local Ollama; fixture mode a deterministic double; failing mode an unavailable one.
// slow-ai: recorded upstreams with a double that never answers until cancelled (cancellation check).
const assistantFetch = mode === 'live' ? undefined : ollamaDouble(mode === 'failing' ? 'unavailable' : mode === 'slow-ai' ? 'slow' : 'valid')
const deps = createDeps({ ...(upstream ? { fetch: (async (input: RequestInfo | URL) => upstream(String(input))) as typeof fetch } : {}), ...(assistantFetch ? { assistantFetch } : {}) })
await startServer({ port, staticRoot: root, deps })
console.log(`ready ${mode} ${port}`)
