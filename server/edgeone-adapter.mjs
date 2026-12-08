import { handleHttpRequest } from './index.mjs';

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function syncEnv(contextEnv) {
  if (!contextEnv || typeof contextEnv !== 'object') return;
  for (const [key, val] of Object.entries(contextEnv)) {
    if (typeof val === 'string' && val !== '' && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

function buildMockResponse(resolve) {
  let status = 200;
  const responseHeaders = new Headers();
  const chunks = [];
  let ended = false;

  const applyHeaders = (hdrs) => {
    if (!hdrs || typeof hdrs !== 'object') return;
    for (const [k, v] of Object.entries(hdrs)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) {
        responseHeaders.delete(k);
        for (const item of v) responseHeaders.append(k, String(item));
      } else {
        responseHeaders.set(k, String(v));
      }
    }
  };

  const mockRes = {
    writeHead(code, reasonOrHeaders, maybeHeaders) {
      status = Number(code) || 200;
      if (typeof reasonOrHeaders === 'object' && reasonOrHeaders !== null) {
        applyHeaders(reasonOrHeaders);
      } else if (typeof maybeHeaders === 'object' && maybeHeaders !== null) {
        applyHeaders(maybeHeaders);
      }
      return mockRes;
    },
    setHeader(key, value) {
      applyHeaders({ [key]: value });
    },
    write(chunk) {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return true;
    },
    end(chunk) {
      if (ended) return;
      ended = true;
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      if (NULL_BODY_STATUSES.has(status)) {
        resolve(new Response(null, { status, headers: responseHeaders }));
        return;
      }
      const bodyBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      resolve(new Response(bodyBuf, { status, headers: responseHeaders }));
    },
  };

  return mockRes;
}

export async function handleEdgeOneRequest(context) {
  try {
    syncEnv(context?.env);
    const request = context?.request || context;
    const parsed = new URL(request.url);
    const headers = {};
    if (request.headers && typeof request.headers.forEach === 'function') {
      request.headers.forEach((value, key) => {
        headers[String(key).toLowerCase()] = value;
      });
    }
    if (!headers.host) headers.host = parsed.host;
    const proto = parsed.protocol.replace(':', '') || 'https';
    if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = proto;

    let _rawBodyBuffer = null;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      _rawBodyBuffer = Buffer.from(await request.arrayBuffer());
    }

    const mockReq = {
      method: request.method,
      url: parsed.pathname + parsed.search,
      headers,
      _protocol: proto,
      _rawBodyBuffer,
    };

    return await new Promise((resolve, reject) => {
      const mockRes = buildMockResponse(resolve);
      handleHttpRequest(mockReq, mockRes).catch(reject);
    });
  } catch (err) {
    console.error('[EdgeOne Adapter Error]', err);
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || '服务器内部错误' }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }
}

export const onRequest = handleEdgeOneRequest;
export default handleEdgeOneRequest;
