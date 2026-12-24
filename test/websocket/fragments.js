'use strict'

const { test, skip } = require('tap')
const { WebSocketServer } = require('ws')
const { WebSocket, Agent } = require('../..')
const diagnosticsChannel = require('diagnostics_channel')
const { nodeMajor } = require('../../lib/core/util')

if (nodeMajor < 18) {
  skip('websockets are not supported in node < v18')
  process.exit()
}

test('Fragmented frame with a ping frame in the middle of it', (t) => {
  t.plan(2)

  const server = new WebSocketServer({ port: 0 })

  server.on('connection', (ws) => {
    const socket = ws._socket

    socket.write(Buffer.from([0x01, 0x03, 0x48, 0x65, 0x6c])) // Text frame "Hel"
    socket.write(Buffer.from([0x89, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f])) // ping "Hello"
    socket.write(Buffer.from([0x80, 0x02, 0x6c, 0x6f])) // Text frame "lo"
  })

  t.teardown(() => {
    for (const client of server.clients) {
      client.close()
    }

    server.close()
  })

  const ws = new WebSocket(`ws://localhost:${server.address().port}`)

  ws.addEventListener('message', ({ data }) => {
    t.same(data, 'Hello')

    ws.close()
  })

  diagnosticsChannel.channel('undici:websocket:ping').subscribe(
    ({ payload }) => t.same(payload, Buffer.from('Hello'))
  )
})

// The parser keeps the payload of every data frame received with FIN=0 until
// a continuation frame with FIN=1 ends the message, so the fragments below are
// written as raw text frames with FIN=0. Each test ends the message with a
// final continuation frame: without the limit the message is delivered and
// the test fails on it rather than hanging.
function testTooManyFragments (name, fragment) {
  test(name, (t) => {
    t.plan(5)

    const agent = new Agent({
      webSocket: {
        maxFragments: 3
      }
    })

    const server = new WebSocketServer({ port: 0 })

    server.on('connection', (ws) => {
      ws.on('close', (code, reason) => {
        t.equal(code, 1008)
        t.equal(reason.toString(), 'Too many message fragments')
      })

      const socket = ws._socket

      socket.write(fragment)
      socket.write(fragment)
      socket.write(fragment)
      socket.write(fragment)
      socket.write(Buffer.from([0x80, 0x01, 0x61])) // Continuation frame "a", fin=1
    })

    t.teardown(async () => {
      server.close()
      await agent.close()
    })

    const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`, {
      dispatcher: agent
    })

    client.addEventListener('message', () => {
      t.fail('message should not be received')
      client.close()
    })

    client.addEventListener('error', (event) => {
      t.equal(event.error.message, 'Too many message fragments')
    })

    client.addEventListener('close', (event) => {
      t.equal(event.code, 1006)
      t.equal(client.readyState, WebSocket.CLOSED)
    })
  })
}

testTooManyFragments(
  'Too many fragments (uncompressed)',
  Buffer.from([0x01, 0x01, 0x61]) // Text frame "a", fin=0
)

test('Empty first fragment followed by non-empty continuation delivers the message', (t) => {
  // RFC 6455 §5.4 allows zero-byte fragments. A conforming server that opens
  // a fragmented message with an empty frame must be honored: the parser must
  // recognize the in-progress fragmented message when the continuation arrives.
  t.plan(1)

  const server = new WebSocketServer({ port: 0 })

  server.on('connection', (ws) => {
    ws.send('', { fin: false })
    ws.send('hello', { fin: true })
  })

  t.teardown(() => {
    for (const client of server.clients) {
      client.close()
    }

    server.close()
  })

  const ws = new WebSocket(`ws://localhost:${server.address().port}`)

  ws.addEventListener('message', ({ data }) => {
    t.equal(data, 'hello')

    ws.close()
  })
})

testTooManyFragments(
  'Too many empty fragments triggers close 1008',
  Buffer.from([0x01, 0x00]) // Text frame fin=0, len=0
)
