import dgram from 'node:dgram';
import os from 'node:os';

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

const VIRTUAL_IFACE_RE =
  /(vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|tailscale|zerotier|hamachi|bluetooth|isatap|teredo)/i;

function scoreIpv4(ifaceName, addr) {
  let score = 0;
  if (!VIRTUAL_IFACE_RE.test(ifaceName)) score += 100;
  if (/wi-?fi|wlan|ethernet/i.test(ifaceName)) score += 40;
  if (addr.startsWith('192.168.')) score += 30;
  else if (addr.startsWith('10.')) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) score += 15;
  return score;
}

let cachedLanIpv4s = null;
let cachedLanIpv4sAt = 0;

export function getActiveLanIpv4List({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedLanIpv4s && now - cachedLanIpv4sAt < 5000) {
    return cachedLanIpv4s;
  }
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const info of entries || []) {
      if (
        info &&
        info.family === 'IPv4' &&
        !info.internal &&
        info.address &&
        !info.address.startsWith('169.254.')
      ) {
        candidates.push({
          name,
          address: info.address,
          score: scoreIpv4(name, info.address)
        });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  cachedLanIpv4s = candidates;
  cachedLanIpv4sAt = now;
  return candidates;
}

export function getPrimaryLanIpv4() {
  return getActiveLanIpv4List()[0]?.address || '127.0.0.1';
}

function encodeDnsName(hostname) {
  const parts = hostname.replace(/\.$/, '').split('.').filter(Boolean);
  const chunks = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    chunks.push(Buffer.from([b.length]), b);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function readDnsName(buf, startOffset) {
  const labels = [];
  let off = startOffset;
  let jumped = false;
  let endOffset = startOffset;
  let guard = 0;

  while (off < buf.length && guard++ < 64) {
    const len = buf[off];
    if (len === 0) {
      if (!jumped) endOffset = off + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (off + 1 >= buf.length) return null;
      const ptr = ((len & 0x3f) << 8) | buf[off + 1];
      if (!jumped) endOffset = off + 2;
      jumped = true;
      off = ptr;
      continue;
    }
    off += 1;
    if (off + len > buf.length) return null;
    labels.push(buf.subarray(off, off + len).toString('utf8'));
    off += len;
    if (!jumped) endOffset = off;
  }

  return { name: labels.join('.').toLowerCase(), nextOffset: endOffset };
}

function parseQuestions(msg) {
  if (msg.length < 12) return [];
  const flags = msg.readUInt16BE(2);
  if (flags & 0x8000) return []; // Ignore DNS responses (QR=1)
  const qdCount = msg.readUInt16BE(4);
  if (qdCount === 0 || qdCount > 32) return [];

  const questions = [];
  let off = 12;
  for (let i = 0; i < qdCount; i++) {
    const parsed = readDnsName(msg, off);
    if (!parsed || parsed.nextOffset + 4 > msg.length) break;
    const qtype = msg.readUInt16BE(parsed.nextOffset);
    const qclassRaw = msg.readUInt16BE(parsed.nextOffset + 2);
    const unicast = Boolean(qclassRaw & 0x8000);
    const qclass = qclassRaw & 0x7fff;
    questions.push({ name: parsed.name, qtype, qclass, unicast });
    off = parsed.nextOffset + 4;
  }
  return questions;
}

function buildNsecOnlyARecord(hostname, ttlSec = 120) {
  const nameBuf = encodeDnsName(hostname);
  // RFC 6762 §6.1 / RFC 4034: Type Bit Map indicating ONLY Type 1 (A) exists (no AAAA)
  const typeBitmap = Buffer.from([0x00, 0x01, 0x40]);
  const rdata = Buffer.concat([nameBuf, typeBitmap]);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(47, 0); // TYPE NSEC
  meta.writeUInt16BE(0x8001, 2); // CLASS IN + cache-flush bit
  meta.writeUInt32BE(ttlSec, 4);
  meta.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([nameBuf, meta, rdata]);
}

export function buildARecordResponse(hostname, ipv4, ttlSec = 120) {
  const octets = ipv4.split('.').map((n) => Number(n));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }

  const hdr = Buffer.alloc(12);
  hdr.writeUInt16BE(0x8400, 2); // QR=1 (response), AA=1 (authoritative)
  hdr.writeUInt16BE(1, 6); // ANCOUNT=1 (A record)
  hdr.writeUInt16BE(1, 10); // ARCOUNT=1 (NSEC negative cache for AAAA)

  const nameBuf = encodeDnsName(hostname);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(1, 0); // TYPE A
  meta.writeUInt16BE(0x8001, 2); // CLASS IN + cache-flush bit
  meta.writeUInt32BE(ttlSec, 4); // TTL seconds
  meta.writeUInt16BE(4, 8); // RDLENGTH = 4 bytes

  const nsecRec = buildNsecOnlyARecord(hostname, ttlSec);
  return Buffer.concat([hdr, nameBuf, meta, Buffer.from(octets), nsecRec]);
}

export function buildAaaaNodataResponse(hostname, ipv4, ttlSec = 120) {
  const hdr = Buffer.alloc(12);
  hdr.writeUInt16BE(0x8400, 2); // QR=1, AA=1, RCODE=0 (NOERROR / NODATA)
  hdr.writeUInt16BE(1, 6); // ANCOUNT=1 (NSEC proving only A exists, no AAAA)

  const nsecRec = buildNsecOnlyARecord(hostname, ttlSec);
  const octets = String(ipv4 || '')
    .split('.')
    .map((n) => Number(n));
  if (octets.length === 4 && !octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    hdr.writeUInt16BE(1, 10); // ARCOUNT=1 (include A record right away)
    const nameBuf = encodeDnsName(hostname);
    const meta = Buffer.alloc(10);
    meta.writeUInt16BE(1, 0);
    meta.writeUInt16BE(0x8001, 2);
    meta.writeUInt32BE(ttlSec, 4);
    meta.writeUInt16BE(4, 8);
    return Buffer.concat([hdr, nsecRec, nameBuf, meta, Buffer.from(octets)]);
  }
  return Buffer.concat([hdr, nsecRec]);
}

function pickBestIpForSender(senderIp, candidates) {
  if (!candidates.length) return '127.0.0.1';
  if (senderIp) {
    const prefix3 = senderIp.split('.').slice(0, 3).join('.') + '.';
    const sameSubnet = candidates.find((c) => c.address.startsWith(prefix3));
    if (sameSubnet) return sameSubnet.address;
  }
  return candidates[0].address;
}

/**
 * Starts a zero-dependency RFC 6762 mDNS responder advertising `hostname` (default `vietvoice.local`)
 * mapped dynamically to this machine's current LAN IPv4 address.
 */
export function startMdnsResponder({ hostname = process.env.MDNS_HOST || 'vietvoice.local' } = {}) {
  const normalized = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!normalized || normalized === 'off' || normalized === 'false') {
    return { hostname: '', close: () => {} };
  }
  const fqdn = normalized.endsWith('.local') ? normalized : `${normalized}.local`;

  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let closed = false;

  const announce = (ttlSec = 120) => {
    if (closed) return;
    const ip = getPrimaryLanIpv4();
    if (!ip || ip === '127.0.0.1') return;
    const pkt = buildARecordResponse(fqdn, ip, ttlSec);
    if (!pkt) return;
    try {
      sock.send(pkt, MDNS_PORT, MDNS_ADDR);
    } catch {}
  };

  sock.on('error', (err) => {
    console.warn(`[mDNS] Khong the phat ten mien ${fqdn}: ${err.message}`);
  });

  sock.on('message', (msg, rinfo) => {
    if (closed) return;
    const questions = parseQuestions(msg);
    if (questions.length === 0) return;

    const matchA = questions.find(
      (q) => q.name === fqdn && (q.qtype === 1 || q.qtype === 255) && (q.qclass === 1 || q.qclass === 255)
    );
    const matchAAAA = !matchA
      ? questions.find((q) => q.name === fqdn && q.qtype === 28 && (q.qclass === 1 || q.qclass === 255))
      : null;
    const match = matchA || matchAAAA;
    if (!match) return;

    const candidates = getActiveLanIpv4List();
    const replyIp = pickBestIpForSender(rinfo?.address, candidates);
    const pkt = matchA
      ? buildARecordResponse(fqdn, replyIp, 120)
      : buildAaaaNodataResponse(fqdn, replyIp, 120);
    if (!pkt) return;

    try {
      if (match.unicast && rinfo?.address && rinfo?.port) {
        sock.send(pkt, rinfo.port, rinfo.address);
      } else {
        sock.send(pkt, MDNS_PORT, MDNS_ADDR);
      }
    } catch {}
  });

  sock.bind(MDNS_PORT, () => {
    const candidates = getActiveLanIpv4List({ forceRefresh: true });
    const joined = new Set();
    for (const c of candidates) {
      if (joined.has(c.address)) continue;
      try {
        sock.addMembership(MDNS_ADDR, c.address);
        joined.add(c.address);
      } catch {}
    }
    if (joined.size === 0) {
      try {
        sock.addMembership(MDNS_ADDR);
      } catch {}
    }
    try {
      sock.setMulticastTTL(255);
      sock.setMulticastLoopback(true);
    } catch {}

    // Initial unsolicited announcements per RFC 6762
    announce(120);
    setTimeout(() => announce(120), 1000);
  });

  const periodic = setInterval(() => announce(120), 60000);
  periodic.unref?.();

  const close = () => {
    if (closed) return;
    announce(0); // RFC 6762 goodbye packet so clients immediately drop stale IP
    closed = true;
    clearInterval(periodic);
    try {
      sock.close();
    } catch {}
  };

  return { hostname: fqdn, close };
}
