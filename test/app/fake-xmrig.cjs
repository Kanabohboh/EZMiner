#!/usr/bin/env node
// テスト専用の、XMRigの代役。計算は一切しない。
// 操作用の窓口(HTTP API)の受け答えだけを、本物(6.27.0)と同じ形でまねる。

const fs = require('node:fs');
const http = require('node:http');

const configFile = process.argv.find((arg) => arg.startsWith('--config=')).slice('--config='.length);
let config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const measuring = Boolean(config.benchmark);
const { port, 'access-token': token } = config.http;

let connectedAt = Date.now() + 700;
let paused = false;
let accepted = 0;
const log = (line) => process.stdout.write(`${line}\n`);

log(' * ABOUT        XMRig/6.27.0 (test double)');
log(` * HTTP API     127.0.0.1:${port}`);

const threads = () => config.cpu['*'].threads;
const connected = () => !measuring && Date.now() >= connectedAt;
const hashing = () => (measuring || connected()) && !paused;

setInterval(() => {
  if (connected() && !paused) {
    accepted += 1;
    log(`[test]  cpu      accepted (${accepted}/0) diff 120000 (31 ms)`);
  }
}, 1500);

function summary() {
  const speed = hashing() ? threads() * 610 * (0.98 + Math.random() * 0.04) : null;
  return {
    version: '6.27.0',
    kind: 'miner',
    cpu: { brand: 'Test CPU', cores: 8, threads: 16, l2: 8 * 1024 * 1024, l3: 32 * 1024 * 1024 },
    donate_level: 1,
    paused,
    algo: 'rx/0',
    hashrate: { total: [speed, speed, null], highest: speed },
    results: { shares_good: accepted, shares_total: accepted },
    connection: connected()
      ? {
          pool: config.pools[0].url,
          ip: '127.0.0.1',
          uptime_ms: Date.now() - connectedAt,
          uptime: 1,
          failures: 0,
          tls: 'TLSv1.3',
          accepted,
          rejected: 0,
        }
      : { pool: '', ip: null, uptime_ms: 0, uptime: 0, failures: 0, tls: null, accepted, rejected: 0 },
  };
}

http
  .createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(403).end();
        return;
      }
      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      if (request.method === 'GET' && request.url === '/2/summary') {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(summary()));
      } else if (request.method === 'GET' && request.url === '/1/config') {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(config));
      } else if (request.method === 'PUT' && request.url === '/1/config') {
        if (JSON.stringify(body.pools) !== JSON.stringify(config.pools)) {
          connectedAt = Date.now() + 700;
          log(`[test]  net      use pool ${body.pools[0].url} ${body.pools[0].user}`);
        }
        config = body;
        response.writeHead(204).end();
      } else if (request.method === 'POST' && request.url === '/json_rpc') {
        paused = body.method === 'pause' ? true : body.method === 'resume' ? false : paused;
        // 本物は /json_rpc に同じ応答を2回続けて返すので、それもまねる
        const text = JSON.stringify({ result: { status: 'OK' }, jsonrpc: '2.0', id: body.id });
        const raw = `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\n${text}`;
        request.socket.end(raw + raw);
      } else {
        response.writeHead(404).end();
      }
    });
  })
  .listen(port, '127.0.0.1');
