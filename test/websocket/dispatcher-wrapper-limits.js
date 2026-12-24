'use strict'

// WebSocket reads its receive limit (maxFragments) from the dispatcher's
// `webSocketOptions`. Wrappers such as MockAgent must report the wrapped
// agent's limit, and a dispatcher that doesn't provide any must get the
// default limit, not none.
//
// The parser keeps the payload of every data frame received with FIN=0 until
// a continuation frame with FIN=1 ends the message, so the fragments are
// written as raw binary frames with FIN=0, followed by one continuation frame
// that ends the message. If a limit is not applied the message is delivered,
// and the test fails on it rather than hanging.

const { test, skip } = require('tap')
const { once } = require('events')
const { WebSocketServer } = require('ws')
const { Agent, MockAgent, WebSocket } = require('../..')
const { nodeMajor } = require('../../lib/core/util')

if (nodeMajor < 18) {
  skip('websockets are not supported in node < v18')
  process.exit()
}

const webSocket = { maxFragments: 8 }

const wrappers = {
  MockAgent: (opts) => {
    const agent = new MockAgent(opts)
    agent.enableNetConnect()
    return agent
  },
  'MockAgent({ agent })': (opts) => {
    const agent = new MockAgent({ agent: new Agent(opts) })
    agent.enableNetConnect()
    return agent
  }
}

// A dispatcher that only implements `dispatch`, so it has no webSocketOptions.
function customDispatcher (t) {
  const agent = new Agent()
  t.teardown(() => agent.close())
  return { dispatch: (opts, handler) => agent.dispatch(opts, handler) }
}

// A message of `count` one-byte fragments: count - 1 binary frames with FIN=0
// and a continuation frame with FIN=1.
function fragments (count) {
  const frames = []
  for (let i = 0; i < count - 1; i++) {
    frames.push(Buffer.from([0x02, 0x01, 0x61]))
  }
  frames.push(Buffer.from([0x80, 0x01, 0x61]))
  return Buffer.concat(frames)
}

// Starts a server that writes `data` to each connection's socket and
// resolves `closed` with the close code and reason it receives.
async function startServer (t, data) {
  const server = new WebSocketServer({ port: 0 })
  t.teardown(() => server.close())
  await once(server, 'listening')

  const closed = new Promise((resolve) => {
    server.on('connection', (ws) => {
      ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }))
      ws._socket.write(data)
    })
  })

  return { url: `ws://127.0.0.1:${server.address().port}`, closed }
}

// Resolves once the connection is closed with the size of the message
// received, if any, and the error the connection failed with, if any.
function connect (url, dispatcher) {
  const ws = new WebSocket(url, { dispatcher })
  const result = {}

  return new Promise((resolve) => {
    ws.onmessage = (event) => {
      result.size = event.data.size
      ws.close()
    }

    ws.onerror = (event) => {
      result.error = event.error.message
    }

    ws.onclose = () => resolve(result)
  })
}

for (const [name, wrap] of Object.entries(wrappers)) {
  test(`${name} applies the wrapped agent's maxFragments`, async (t) => {
    const dispatcher = wrap({ webSocket })
    t.teardown(() => dispatcher.close())
    const server = await startServer(t, fragments(20))

    t.same(await connect(server.url, dispatcher), { error: 'Too many message fragments' })
    t.same(await server.closed, { code: 1008, reason: 'Too many message fragments' })
  })

  test(`${name} delivers messages within the wrapped agent's limits`, async (t) => {
    const dispatcher = wrap({ webSocket })
    t.teardown(() => dispatcher.close())
    const server = await startServer(t, fragments(8))

    t.same(await connect(server.url, dispatcher), { size: 8 })
    t.equal((await server.closed).code, 1005)
  })
}

test('a dispatcher without webSocketOptions gets the default maxFragments', async (t) => {
  // One more than the default of 131072.
  const server = await startServer(t, fragments(131073))

  t.same(await connect(server.url, customDispatcher(t)), { error: 'Too many message fragments' })
  t.same(await server.closed, { code: 1008, reason: 'Too many message fragments' })
})

test('an explicit 0 still disables the limit through a wrapper', async (t) => {
  const dispatcher = wrappers['MockAgent({ agent })']({ webSocket: { maxFragments: 0 } })
  t.teardown(() => dispatcher.close())
  // More fragments than the default limit, so a 0 replaced by the default
  // would fail this.
  const server = await startServer(t, fragments(131073))

  t.same(await connect(server.url, dispatcher), { size: 131073 })
  t.equal((await server.closed).code, 1005)
})
