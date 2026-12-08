// 在线对战连接层（规格 online-v1.md A 节）：WebRTC 数据通道 + 两种信令。
// 1) 房间码：PeerJS 公共服务器协议（只用它转发 OFFER/ANSWER，不引入 PeerJS 库）。
// 2) 手动连接码：把连接信息编码成一段文字，双方用聊天软件互发，不依赖任何服务器。
import type { NetMsg } from './lockstep';

export interface Link {
  send(msg: NetMsg): void;
  close(): void;
  onmessage: (msg: NetMsg) => void;
  onclose: () => void;
}

export class NetFail extends Error {
  constructor(readonly code: 'no-room' | 'signal' | 'ice' | 'timeout' | 'code' | 'cancel', message: string) { super(message); }
}

/** 默认公共信令服务器与 STUN；测试可用 ?signal=ws://… 和 localStorage pf-ice 覆盖。 */
export const DEFAULT_SIGNAL = 'wss://0.peerjs.com/peerjs';
const DEFAULT_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const CONNECT_MS = 25_000, GATHER_MS = 4000, HEARTBEAT_MS = 5000;
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function setting(key: string): string | null {
  try {
    const q = new URLSearchParams(location.search).get(key);
    if (q !== null) return q;
    return localStorage.getItem('pf-' + key);
  } catch { return null; }
}
export function signalUrl() { return setting('signal') || DEFAULT_SIGNAL; }
function iceServers(): RTCIceServer[] {
  const raw = setting('ice');
  if (raw === null) return DEFAULT_ICE;
  try { return JSON.parse(raw) as RTCIceServer[]; } catch { return DEFAULT_ICE; }
}

function randomText(n: number, chars = CODE_CHARS) {
  const a = new Uint32Array(n);
  crypto.getRandomValues(a);
  return [...a].map(x => chars[x % chars.length]).join('');
}
export const newRoomCode = () => randomText(6);
/** 用户输入的房间码 → 规范形式；不合法返回 null。 */
export function normalizeCode(text: string): string | null {
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/I|L/g, '1');
  return s.length === 6 && [...s].every(ch => CODE_CHARS.includes(ch)) ? s : null;
}
const hostId = (code: string) => `pxfb-${code}`;

// —— WebRTC ——
function newPc() { return new RTCPeerConnection({ iceServers: iceServers() }); }

/** 等 ICE 收集完（或超时，用已有的候选）。 */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(done, GATHER_MS);
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', check); resolve(); }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** 数据通道打开后包成 Link。用类而不是对象字面量：打包器会把字面量里的空回调当成无副作用调用删掉。 */
class ChannelLink implements Link {
  onmessage: (msg: NetMsg) => void = () => {};
  onclose: () => void = () => {};
  private closed = false;
  constructor(private readonly pc: RTCPeerConnection, private readonly dc: RTCDataChannel) {
    dc.onmessage = e => {
      if (this.closed || typeof e.data !== 'string') return;
      let msg: NetMsg;
      try { msg = JSON.parse(e.data) as NetMsg; } catch { return; }
      if (msg && typeof msg.k === 'string') this.onmessage(msg);
    };
    dc.onclose = () => this.lost();
    pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.lost(); });
  }
  send(msg: NetMsg) { if (!this.closed && this.dc.readyState === 'open') this.dc.send(JSON.stringify(msg)); }
  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.dc.close(); } catch { /* 已关 */ }
    try { this.pc.close(); } catch { /* 已关 */ }
  }
  private lost() {
    if (this.closed) return;
    this.closed = true;
    try { this.pc.close(); } catch { /* 已关 */ }
    this.onclose();
  }
}
const linkOf = (pc: RTCPeerConnection, dc: RTCDataChannel): Link => new ChannelLink(pc, dc);

/** 等数据通道打开；ICE 失败或超时报错。 */
function opened(pc: RTCPeerConnection, dc: RTCDataChannel | Promise<RTCDataChannel>, abort?: AbortSignal): Promise<Link> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (e: NetFail) => { if (settled) return; settled = true; clearTimeout(t); try { pc.close(); } catch { /* 已关 */ } reject(e); };
    const t = setTimeout(() => fail(new NetFail('timeout', '连接超时')), CONNECT_MS);
    abort?.addEventListener('abort', () => fail(new NetFail('cancel', '已取消')));
    pc.addEventListener('iceconnectionstatechange', () => {
      if (pc.iceConnectionState === 'failed') fail(new NetFail('ice', '这两台设备之间连不上'));
    });
    Promise.resolve(dc).then(ch => {
      const ok = () => { if (settled) return; settled = true; clearTimeout(t); resolve(linkOf(pc, ch)); };
      ch.binaryType = 'arraybuffer';
      if (ch.readyState === 'open') ok(); else ch.addEventListener('open', ok);
    });
  });
}

/** 发起方：建通道、出 offer（含全部候选）。 */
async function makeOffer() {
  const pc = newPc();
  const dc = pc.createDataChannel('pf', { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return { pc, dc, sdp: pc.localDescription!.sdp };
}
/** 应答方：收 offer、出 answer。 */
async function makeAnswer(sdp: string) {
  const pc = newPc();
  const dc = new Promise<RTCDataChannel>(resolve => { pc.ondatachannel = e => resolve(e.channel); });
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  return { pc, dc, sdp: pc.localDescription!.sdp };
}

// —— 房间码（PeerJS 服务器协议）——
interface SignalMsg { type: string; src?: string; dst?: string; payload?: { sdp?: string } }
function openSignal(id: string, abort?: AbortSignal) {
  const url = `${signalUrl()}?key=peerjs&id=${encodeURIComponent(id)}&token=${randomText(10, 'abcdefghijklmnopqrstuvwxyz0123456789')}&version=1.5.5`;
  const ws = new WebSocket(url);
  const beat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'HEARTBEAT' })); }, HEARTBEAT_MS);
  const close = () => { clearInterval(beat); try { ws.close(); } catch { /* 已关 */ } };
  abort?.addEventListener('abort', close);
  const send = (m: SignalMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  return { ws, send, close };
}

/** 建房：拿到房间码后回调 onCode，等第一个人加入。 */
export function hostRoom(onCode: (code: string) => void, abort?: AbortSignal): Promise<Link> {
  return new Promise((resolve, reject) => {
    let tries = 0;
    let busy = false;
    const start = () => {
      const code = newRoomCode();
      const s = openSignal(hostId(code), abort);
      const fail = (e: NetFail) => { s.close(); reject(e); };
      abort?.addEventListener('abort', () => fail(new NetFail('cancel', '已取消')));
      s.ws.onerror = () => fail(new NetFail('signal', '房间服务器连不上（可改用手动连接）'));
      s.ws.onmessage = async e => {
        let m: SignalMsg;
        try { m = JSON.parse(String(e.data)) as SignalMsg; } catch { return; }
        if (m.type === 'OPEN') onCode(code);
        else if (m.type === 'ID-TAKEN' && tries++ < 3) { s.close(); start(); }
        else if (m.type === 'ID-TAKEN' || m.type === 'ERROR') fail(new NetFail('signal', '房间服务器出错（可改用手动连接）'));
        else if (m.type === 'OFFER' && m.src && m.payload?.sdp && !busy) {
          busy = true;
          try {
            const a = await makeAnswer(m.payload.sdp);
            s.send({ type: 'ANSWER', dst: m.src, payload: { sdp: a.sdp } });
            const link = await opened(a.pc, a.dc, abort);
            s.close();
            resolve(link);
          } catch (err) { busy = false; if (err instanceof NetFail && err.code === 'cancel') fail(err); }
        }
      };
    };
    start();
  });
}

/** 加入房间。 */
export function joinRoom(code: string, abort?: AbortSignal): Promise<Link> {
  return new Promise((resolve, reject) => {
    const s = openSignal(`pxfb-g-${randomText(8, 'abcdefghijklmnopqrstuvwxyz0123456789')}`, abort);
    let done = false;
    const fail = (e: NetFail) => { if (done) return; done = true; s.close(); reject(e); };
    abort?.addEventListener('abort', () => fail(new NetFail('cancel', '已取消')));
    s.ws.onerror = () => fail(new NetFail('signal', '房间服务器连不上（可改用手动连接）'));
    let offer: Awaited<ReturnType<typeof makeOffer>> | null = null;
    s.ws.onmessage = async e => {
      let m: SignalMsg;
      try { m = JSON.parse(String(e.data)) as SignalMsg; } catch { return; }
      if (m.type === 'OPEN') {
        offer = await makeOffer();
        s.send({ type: 'OFFER', dst: hostId(code), payload: { sdp: offer.sdp } });
        opened(offer.pc, offer.dc, abort).then(link => { done = true; s.close(); resolve(link); }, fail);
      } else if (m.type === 'EXPIRE' || m.type === 'LEAVE') fail(new NetFail('no-room', '找不到这个房间（房间码错了，或房主已离开）'));
      else if (m.type === 'ERROR') fail(new NetFail('signal', '房间服务器出错（可改用手动连接）'));
      else if (m.type === 'ANSWER' && offer && m.payload?.sdp) {
        try { await offer.pc.setRemoteDescription({ type: 'answer', sdp: m.payload.sdp }); } catch { fail(new NetFail('code', '对方回复无效')); }
      }
    };
  });
}

// —— 手动连接码 ——
async function pack(kind: 'o' | 'a', sdp: string): Promise<string> {
  const json = JSON.stringify({ r: kind, s: sdp });
  const bytes = new TextEncoder().encode(json);
  let out = bytes, tag = 'P';
  if (typeof CompressionStream !== 'undefined') {
    const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    out = new Uint8Array(await new Response(s).arrayBuffer());
    tag = 'Z';
  }
  let bin = '';
  for (const b of out) bin += String.fromCharCode(b);
  return 'PF1' + tag + btoa(bin);
}
async function unpack(code: string, kind: 'o' | 'a'): Promise<string> {
  const text = code.replace(/\s/g, '');
  const bad = new NetFail('code', kind === 'o' ? '连接码无效（要粘贴房主给的整段码）' : '回复码无效（要粘贴对方给的整段码）');
  if (!text.startsWith('PF1')) throw bad;
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(text.slice(4)), ch => ch.charCodeAt(0)); } catch { throw bad; }
  if (text[3] === 'Z') {
    if (typeof DecompressionStream === 'undefined') throw new NetFail('code', '这台设备的浏览器太旧，解不开这段码');
    try {
      const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      bytes = new Uint8Array(await new Response(s).arrayBuffer());
    } catch { throw bad; }
  } else if (text[3] !== 'P') throw bad;
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes)) as { r: string; s: string };
    if (v.r !== kind || typeof v.s !== 'string') throw bad;
    return v.s;
  } catch { throw bad; }
}

/** 手动连接·房主：生成连接码；拿到对方回复码后 accept 完成连接。 */
export async function manualHost(abort?: AbortSignal) {
  const o = await makeOffer();
  const link = opened(o.pc, o.dc, abort);
  link.catch(() => {});
  return {
    code: await pack('o', o.sdp),
    async accept(answer: string): Promise<Link> {
      await o.pc.setRemoteDescription({ type: 'answer', sdp: await unpack(answer, 'a') });
      return link;
    },
  };
}

/** 手动连接·客人：粘贴连接码，生成回复码；link 在房主粘贴回复码后完成。 */
export async function manualGuest(offer: string, abort?: AbortSignal) {
  const a = await makeAnswer(await unpack(offer, 'o'));
  const link = opened(a.pc, a.dc, abort);
  link.catch(() => {});
  return { code: await pack('a', a.sdp), link };
}
