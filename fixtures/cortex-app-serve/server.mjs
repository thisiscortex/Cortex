// A real server, so the engine's process supervision and health wait are
// exercised against a real process rather than a stub: started detached,
// answering on the port Cortex chose, and expected to die on SIGTERM.
import http from 'node:http';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]);

http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    // Echoing the token proves the engine's environment reached the process.
    response.end(JSON.stringify({ ok: true, token: (process.env.SERVE_TOKEN ?? '').length }));
    return;
  }
  response.writeHead(404);
  response.end();
}).listen(port, '127.0.0.1');
