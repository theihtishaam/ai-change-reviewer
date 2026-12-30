import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, realpathSync } from 'node:fs';
import { reviewerServer } from './agent-mcp.mjs';

const limit = 1024 * 1024;
const namespace = 'io.modelcontextprotocol/';
const nextVersion = '2026-07-28';
const known = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const send = (res, status, value) => {
  if (value !== undefined) res.setHeader('Content-Type', 'application/json');
  res.writeHead(status);
  res.end(value === undefined ? undefined : JSON.stringify(value));
};
const fail = (res, status, id, code, message) => send(res, status, {
  jsonrpc: '2.0', id: typeof id === 'string' || Number.isSafeInteger(id) ? id : null, error: { code, message },
});

function headerMatches(header, value) {
  if (typeof header !== 'string' || typeof value !== 'string') return false;
  if (header.startsWith('=?base64?')) return header === '=?base64?' + Buffer.from(value).toString('base64') + '?=';
  return header === value;
}

// This listener is intentionally limited to a single private checkout and the
// two read-only tools. No CORS, remote interfaces, persistent sessions or HTML writes.
export async function startLoopback({ token, reports, ...options }) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    throw Error('Set ACR_MCP_TOKEN to 32 random bytes encoded as base64url. Keep it private.');
  }
  if (reports !== undefined) throw Error('Local HTTP does not allow --reports.');
  const expected = Buffer.from('Bearer ' + token);
  const root = realpathSync.native(options.root);
  const original = lstatSync(root, { bigint: true });
  const connection = () => {
    const now = lstatSync(root, { bigint: true });
    if (now.ino !== original.ino || now.dev !== original.dev || !now.isDirectory() ||
        realpathSync.native(root) !== root) throw Error('Checkout changed.');
    return reviewerServer({ ...options, root });
  };
  const stateless = connection();
  const sessions = new Map();
  let host;

  async function receive(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const h = req.headers;
    if (h.host !== host || (h.origin !== undefined && h.origin !== 'http://' + host) ||
        h['sec-fetch-site'] === 'cross-site') return send(res, 403);
    const supplied = Buffer.from(h.authorization || '');
    if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="local-review"');
      return send(res, 401);
    }
    if (req.url !== '/mcp') return send(res, 404);
    const sid = h['mcp-session-id'];
    const session = sessions.get(sid);
    if (req.method === 'DELETE') return send(res, sessions.delete(sid) ? 204 : 404);
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, DELETE');
      return send(res, 405);
    }
    if (!/^application\/json(?:\s*;|$)/i.test(h['content-type'] ?? '') || h['content-encoding']) return send(res, 415);
    // Let clients finish a modest overshoot without buffering it. Closing
    // a socket with unread data can replace the 413 with a Windows TCP reset.
    if (Number(h['content-length']) > 2 * limit) {
      res.setHeader('Connection', 'close');
      return send(res, 413);
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > 2 * limit) {
        res.setHeader('Connection', 'close');
        return send(res, 413);
      }
      if (length <= limit) chunks.push(chunk);
    }
    if (length > limit) return send(res, 413);
    let message;
    try { message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { return fail(res, 400, null, -32700, 'Invalid JSON.'); }
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(res, 400, null, -32600, 'Invalid request.');
    const { method, params, id } = message;
    const version = h['mcp-protocol-version'];
    const metadata = params?._meta?.[namespace + 'protocolVersion'];
    let reply;
    if (metadata !== undefined || method === 'server/discover' || version === nextVersion) {
      if (version === undefined || metadata !== version || h['mcp-method'] !== method ||
          (method === 'tools/call' && !headerMatches(h['mcp-name'], params?.name)) ||
          Object.keys(h).some(key => key.startsWith('mcp-param-'))) {
        return fail(res, 400, id, -32020, 'MCP header mismatch.');
      }
      reply = stateless(message);
      if (reply?.error?.code === -32601) return send(res, 404, reply);
      if ([-32022, -32602, -32600].includes(reply?.error?.code)) return send(res, 400, reply);
    } else if (method === 'initialize') {
      if (sid !== undefined) return send(res, 400);
      const handler = connection();
      reply = handler(message);
      if (reply?.result) {
        for (const [key, value] of sessions) if (Date.now() - value.used > 15 * 60 * 1000) sessions.delete(key);
        if (sessions.size >= 16) return send(res, 429);
        const key = randomBytes(24).toString('base64url');
        sessions.set(key, { handler, used: Date.now(), version: reply.result.protocolVersion });
        res.setHeader('Mcp-Session-Id', key);
      }
    } else {
      if (!session) return send(res, sid ? 404 : 400);
      if (Date.now() - session.used > 15 * 60 * 1000) {
        sessions.delete(sid);
        return send(res, 404);
      }
      if (version !== undefined && (!known.includes(version) || session.version !== version)) return send(res, 400);
      session.used = Date.now();
      reply = session.handler(message);
    }
    return send(res, reply === undefined ? 202 : 200, reply);
  }

  const server = createServer({ headersTimeout: 5000, requestTimeout: 15000, keepAliveTimeout: 4000, maxHeaderSize: 16384 },
    (req, res) => { receive(req, res).catch(() => res.headersSent ? res.destroy() : send(res, 500)); });
  server.maxConnections = 32;
  server.on('checkContinue', (_req, res) => send(res, 417));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      host = '127.0.0.1:' + server.address().port;
      resolve();
    });
  });
  return { url: 'http://' + host + '/mcp', close: () => new Promise(resolve => {
    sessions.clear();
    server.close(resolve);
    server.closeAllConnections();
  }) };
}
