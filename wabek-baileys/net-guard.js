// Addresses a media link may not lead to. The same rules as lib/security.ts of
// WABEK (this server is deployed on its own); tests/numbers checks both copies.
const net = require('net')

function isPrivateV4(ip) {
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
}

/** The eight groups of an IPv6 address as numbers. */
function v6Groups(ip) {
  const s = ip.split('%')[0].replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${(a * 256 + +b).toString(16)}:${(c * 256 + +d).toString(16)}`)
  const [head, tail] = s.split('::').map(p => (p ? p.split(':') : []))
  const all = tail === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
  return all.map(g => parseInt(g, 16))
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) return isPrivateV4(ip)
  if (!net.isIPv6(ip)) return true
  const g = v6Groups(ip)
  const v4 = (hi, lo) => isPrivateV4([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'))
  const zeros = n => g.slice(0, n).every(x => x === 0)
  // IPv4 written as IPv6: ::a.b.c.d (also :: and ::1), ::ffff:a.b.c.d, ::ffff:0:a.b.c.d, 64:ff9b::a.b.c.d (NAT64), 2002:… (6to4)
  if (zeros(6) || (zeros(5) && g[5] === 0xffff) || (zeros(4) && g[4] === 0xffff && g[5] === 0)) return v4(g[6], g[7])
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).some(x => x !== 0) || v4(g[6], g[7])
  if (g[0] === 0x2002) return v4(g[1], g[2])
  // Own networks, link-local, site-local, multicast
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff80) === 0xfe80 || g[0] >= 0xff00
}

module.exports = { isPrivateIp }
