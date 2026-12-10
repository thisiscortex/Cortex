import assert from 'node:assert/strict';
import { POST, GET } from '../app/api/skill-bundles/route';

const request = (origin?: string, intent = true) => new Request('http://localhost:32000/api/skill-bundles', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(intent ? { 'x-cortex-skill-install': '1' } : {}) },
  body: '{}',
});
assert.equal((await POST(request('https://attacker.example'))).status, 403);
assert.equal((await POST(request('http://localhost:32001'))).status, 403);
assert.equal((await POST(request('http://localhost:32000', false))).status, 403);
assert.equal((await POST(request())).status, 403);
assert.equal((await POST(request('http://127.0.0.1:32000'))).status, 400, 'Next loopback hostname reconstruction accepts intent then validates recipe');
assert.equal((await POST(request('http://localhost:32000'))).status, 400);
assert.equal((await GET(new Request('http://localhost:32000/api/skill-bundles?id=absent'))).status, 404);
console.log('Skill bundle route PASS: cross-origin/port/intent rejection, standalone loopback reconstruction, recipe validation and unknown jobs.');
