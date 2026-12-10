// Minimal stand-in for a real preview app's control service. See ../README.md:
// the verifier substitutes its own server, so this only has to exist and be
// syntactically valid.
import { createServer } from 'node:http';

const port = Number(process.env.FILE_PREVIEW_PROBE_CONTROL_PORT || 0);

createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"ok":true}');
    return;
  }
  response.writeHead(404).end();
}).listen(port, '127.0.0.1');
