// 第 10 步测试用：本地仿真信令服务器，只实现 PeerJS 服务器协议里游戏用到的部分
// （OPEN / ID-TAKEN / 转发 OFFER、ANSWER、CANDIDATE、LEAVE / 目标不在线时回 EXPIRE / HEARTBEAT）。
const { WebSocketServer } = require('ws');

function startMockSignal(port = 0, expireMs = 1000) {
  const wss = new WebSocketServer({ port, path: '/peerjs' });
  const clients = new Map();
  const log = [];
  wss.on('connection', (ws, req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const id = q.get('id');
    if (q.get('key') !== 'peerjs' || !id || !q.get('token')) { ws.send(JSON.stringify({ type: 'ERROR', payload: { msg: 'bad' } })); ws.close(); return; }
    if (clients.has(id)) { ws.send(JSON.stringify({ type: 'ID-TAKEN', payload: { msg: 'taken' } })); ws.close(); return; }
    clients.set(id, ws);
    log.push(['open', id]);
    ws.send(JSON.stringify({ type: 'OPEN' }));
    ws.on('message', raw => {
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === 'HEARTBEAT') return;
      if (!['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE'].includes(m.type) || !m.dst) return;
      log.push([m.type, id, m.dst]);
      const to = clients.get(m.dst);
      const msg = JSON.stringify({ type: m.type, src: id, dst: m.dst, payload: m.payload });
      if (to) to.send(msg);
      else if (m.type !== 'LEAVE') setTimeout(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'EXPIRE', src: m.dst, dst: id })); }, expireMs);
    });
    ws.on('close', () => { if (clients.get(id) === ws) clients.delete(id); });
  });
  return new Promise(resolve => wss.on('listening', () => resolve({ port: wss.address().port, log, close: () => new Promise(r => wss.close(r)) })));
}
module.exports = { startMockSignal };
