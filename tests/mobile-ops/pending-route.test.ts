import { test } from 'node:test'
import assert from 'node:assert/strict'
import { offerRoute, takeRoute } from '../../mobile/src/lib/pendingRoute'

const home = { signedIn: true, locked: false, pathname: '/home' }

test('a tapped notification waits for the start screen, the sign-in and the app lock, then opens once', () => {
  offerRoute('n1', '/chat/1')
  assert.equal(takeRoute({ ...home, pathname: '/' }), null)
  assert.equal(takeRoute({ ...home, signedIn: false, pathname: '/welcome' }), null)
  assert.equal(takeRoute({ ...home, pathname: '/verify' }), null)
  assert.equal(takeRoute({ ...home, locked: true }), null)
  assert.equal(takeRoute(home), '/chat/1')
  assert.equal(takeRoute(home), null)
})

test('the tap that started the app is reported twice and counts once; the newest tap wins', () => {
  offerRoute('n2', '/chat/2')
  assert.equal(takeRoute(home), '/chat/2')
  offerRoute('n2', '/chat/2')
  assert.equal(takeRoute(home), null)
  offerRoute('n3', '/chat/3'); offerRoute('n4', null); offerRoute('n5', '/tasks')
  assert.equal(takeRoute(home), '/tasks')
})
