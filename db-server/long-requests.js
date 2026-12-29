// Runs on the database server (127.0.0.1 only, behind the key check of the gateway).
// WABEK sends a request whose address would be too long for the web server as a POST with
// { query, body } and its real method in x-wabek-long (lib/db-server.ts). Here it becomes
// the original request again and goes to PostgREST.
const http = require('http')
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'])
const MAX = 50 * 1024 * 1024

function createLongRequests({ port, host = '127.0.0.1' }) {
  return http.createServer((req, res) => {
    const fail = (status, message) => { if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message })) }
    const method = String(req.headers['x-wabek-long'] || '')
    if (req.method !== 'POST' || !METHODS.has(method)) return fail(400, 'Not a long request')
    const parts = []; let size = 0
    req.on('error', () => res.destroy())
    req.on('data', d => { size += d.length; if (size > MAX) { fail(413, 'Too large'); req.destroy() } else parts.push(d) })
    req.on('end', () => {
      let sent
      try { sent = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return fail(400, 'Not JSON') }
      if (typeof sent?.query !== 'string' || /[\s#]/.test(sent.query) || (sent.body !== null && typeof sent.body !== 'string')) return fail(400, 'Not a long request')
      const headers = { ...req.headers }
      for (const h of ['x-wabek-long', 'content-length', 'transfer-encoding', 'connection', 'expect']) delete headers[h]
      if (sent.body === null) delete headers['content-type']
      else headers['content-length'] = Buffer.byteLength(sent.body)
      const to = http.request({ host, port, method, path: `${req.url.split('?')[0]}?${sent.query}`, headers, maxHeaderSize: 256 * 1024 }, from => {
        // PostgREST repeats the whole address here; the web server in front refuses such an answer.
        delete from.headers['content-location']
        res.writeHead(from.statusCode, from.headers)
        from.pipe(res)
      })
      to.on('error', e => fail(502, e.code || 'No answer'))
      res.on('close', () => to.destroy())
      to.end(sent.body ?? undefined)
    })
  })
}

module.exports = { createLongRequests }
if (require.main === module) createLongRequests({ port: +process.env.REST_PORT }).listen(+process.env.PORT, '127.0.0.1')
