import { createApiServer } from './api.mjs'

const port = Number(process.env.FITBITE_API_PORT ?? 8787)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('FITBITE_API_PORT must be a valid TCP port.')
}

createApiServer().listen(port, '127.0.0.1', () => {
  console.log('FitBite API listening on http://127.0.0.1:' + port)
})
