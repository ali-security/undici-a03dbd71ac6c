'use strict'

const { test, skip } = require('tap')
const { nodeMajor } = require('../../lib/core/util')

if (nodeMajor < 18) {
  skip('websockets are not supported in node < v18')
  process.exit()
}

const { ByteParser } = require('../../lib/websocket/receiver')
const { kController, kReadyState, kResponse } = require('../../lib/websocket/symbols')
const { states } = require('../../lib/websocket/constants')

const invalidFrame = Buffer.from([0x82, 0x7F, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01])

test('ByteParser rejects 64-bit payload lengths with a non-zero upper word', (t) => {
  t.plan(2)

  const calls = {
    abort: 0,
    destroy: 0
  }

  const ws = new EventTarget()
  ws[kController] = {
    abort: () => {
      calls.abort += 1
    }
  }
  ws[kResponse] = {
    socket: {
      destroyed: false,
      destroy: () => {
        calls.destroy += 1
      }
    }
  }

  const parser = new ByteParser(ws)

  parser.write(invalidFrame)

  setImmediate(() => {
    t.equal(calls.abort, 1)
    t.equal(calls.destroy, 1)
    parser.destroy()
  })
})

test('ByteParser sends a single 1008 Close frame when there are too many fragments', (t) => {
  t.plan(8)

  const calls = {
    abort: 0,
    destroy: 0,
    error: 0
  }
  const writes = []

  const ws = new EventTarget()
  ws[kReadyState] = states.OPEN
  ws[kController] = {
    abort: () => {
      calls.abort += 1
    }
  }
  ws[kResponse] = {
    socket: {
      destroyed: false,
      write: (data, callback) => {
        writes.push(data)
        process.nextTick(callback)
      },
      destroy: () => {
        calls.destroy += 1
      }
    }
  }
  ws.addEventListener('error', () => {
    calls.error += 1
  })

  const parser = new ByteParser(ws, { maxFragments: 2 })

  const fragment = Buffer.from([0x01, 0x01, 0x61]) // Text frame "a", fin=0

  // The third fragment goes over the limit; the rest must be ignored.
  parser.write(Buffer.concat([fragment, fragment, fragment, fragment]))
  parser.write(Buffer.concat([fragment, fragment, fragment]))

  setImmediate(() => {
    t.equal(writes.length, 1)

    // Client frames are masked: FIN + CLOSE, MASK + length, 4-byte mask key.
    const frame = writes[0]
    const reason = 'Too many message fragments'
    t.equal(frame[0], 0x88)
    t.equal(frame[1], 0x80 | (2 + reason.length))

    const body = Buffer.from(frame.subarray(6))
    for (let i = 0; i < body.length; i++) {
      body[i] ^= frame[2 + (i % 4)]
    }
    t.equal(body.readUInt16BE(0), 1008)
    t.equal(body.subarray(2).toString('utf-8'), reason)

    t.equal(calls.abort, 1)
    t.equal(calls.destroy, 1)
    t.equal(calls.error, 1)
    parser.destroy()
  })
})
