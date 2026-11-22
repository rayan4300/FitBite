import { createApiHandler } from './api.mjs'

// Vercel supplies the Node request and response. No local listener is started.
export default createApiHandler()
