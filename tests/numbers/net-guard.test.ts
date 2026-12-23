// Links to media must not lead into a private network. WABEK and the QR server
// are deployed separately and each has its own copy of the check.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPrivateIp } from '../../lib/security'
import * as server from '../../wabek-baileys/net-guard'

const PRIVATE = [
  '0.0.0.0', '10.0.0.5', '127.0.0.1', '100.64.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
  '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1',
  // The same addresses written as IPv6, the way a browser and new URL() write them too
  '::ffff:10.0.0.5', '::ffff:a00:5', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1', '::7f00:1', '::ffff:0:a00:5',
  '64:ff9b::a00:5', '64:ff9b::169.254.169.254', '64:ff9b:1::1', '2002:a00:5::1', 'not an address',
]
const PUBLIC = ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1', '2a00:1450:4006:80b::200e']

for (const [name, check] of [['WABEK', isPrivateIp], ['QR server', server.isPrivateIp]] as const) {
  test(`${name}: private and public addresses in every form`, () => {
    for (const ip of PRIVATE) assert.equal(check(ip), true, ip)
    for (const ip of PUBLIC) assert.equal(check(ip), false, ip)
    assert.equal(check(new URL('http://[::ffff:10.0.0.1]/').hostname.slice(1, -1)), true)
  })
}
