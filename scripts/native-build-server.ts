import path from 'node:path';
import type {IncomingMessage, ServerResponse} from 'node:http';
import type {Plugin} from 'vite';

/**
 * Local native builds for `pnpm dev`. The page sends a prepared build request; this
 * process runs csc.exe (WebView2) or Gradle (Android) and returns the file.
 *
 * Only the dev server's own page may call it: the server listens on 127.0.0.1 and
 * every request must carry a matching Origin and Host, so other websites open in the
 * same browser cannot start builds. Requests are capped at 1 GiB.
 */
const maximumRequestBytes = 1024 * 1024 * 1024;
const route = '/__native-build';

// Wire format: 4-byte big-endian JSON length, JSON metadata, site zip, icon bytes.
function decodeRequest(body: Buffer) {
  if (body.length < 4) throw Error('Malformed build request.');
  const length = body.readUInt32BE(0);
  if (length > 64 * 1024 || 4 + length > body.length) throw Error('Malformed build request.');
  const meta = JSON.parse(body.subarray(4, 4 + length).toString('utf8'));
  const rest = body.subarray(4 + length);
  if (!Number.isSafeInteger(meta.siteBytes) || !Number.isSafeInteger(meta.iconBytes) || meta.siteBytes + meta.iconBytes !== rest.length) throw Error('Malformed build request.');
  const site = new Uint8Array(rest.subarray(0, meta.siteBytes));
  const icon = meta.iconBytes ? {data: new Uint8Array(rest.subarray(meta.siteBytes)), mediaType: meta.iconType} : undefined;
  const {siteBytes, iconBytes, iconType, ...request} = meta;
  return {...request, site, ...(icon ? {icon} : {})};
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maximumRequestBytes) {reject(Object.assign(Error('Build request is larger than 1 GiB.'), {status: 413})); request.destroy(); return;}
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function sameOrigin(request: IncomingMessage): boolean {
  const host = request.headers.host;
  const origin = request.headers.origin;
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  // Fetch from the page always sends Origin on POST; GET status checks come from the same page.
  if (request.method === 'GET') return !origin || origin === `http://${host}`;
  return origin === `http://${host}`;
}

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(value));
};

export function nativeBuildServer(root: string): Plugin {
  return {
    name: 'gandi-packager-native-build',
    apply: 'serve',
    async configureServer(server) {
      // Load the built Node entry lazily so a missing build only disables native targets.
      const load = async () => {
        const module = await import(/* @vite-ignore */ new URL('file:///' + path.join(root, 'packages/core/dist/native-build.js').replace(/\\/g, '/')).href);
        const toolchains = {
          webview2SDK: module.webview2SDKLoader(path.join(root, '.local/webview2')),
          android: module.androidToolchainFromEnvironment()
        };
        return {module, toolchains};
      };
      let builder: Awaited<ReturnType<typeof load>> | undefined;
      let busy = false;
      server.middlewares.use(route, async (request, response) => {
        try {
          if (!sameOrigin(request)) return json(response, 403, {error: 'Native builds are only available to the local packager page.'});
          builder ||= await load();
          if (request.method === 'GET') return json(response, 200, {targets: builder.module.nativeAvailability(builder.toolchains)});
          if (request.method !== 'POST') return json(response, 405, {error: 'Method not allowed.'});
          if (busy) return json(response, 409, {error: 'Another native build is running. Wait for it to finish.'});
          busy = true;
          const abort = new AbortController();
          response.on('close', () => {if (!response.writableEnded) abort.abort();});
          try {
            const buildRequest = decodeRequest(await readBody(request));
            const result = await builder.module.buildNative(buildRequest, builder.toolchains, {signal: abort.signal});
            response.statusCode = 200;
            response.setHeader('Content-Type', 'application/octet-stream');
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('X-Filename', encodeURIComponent(result.filename));
            response.setHeader('X-Warnings', encodeURIComponent(JSON.stringify(result.warnings || [])));
            response.end(Buffer.from(result.data));
          } finally {busy = false;}
        } catch (cause) {
          const error = cause as Error & {status?: number; code?: string};
          if (!response.headersSent) json(response, error.status || (error.code === 'NATIVE_UNAVAILABLE' ? 503 : 500), {error: error.message, code: error.code});
          else response.destroy();
        }
      });
    }
  };
}
