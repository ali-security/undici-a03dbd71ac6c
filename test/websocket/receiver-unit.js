'use strict'

const { test, skip } = require('tap')
const { nodeMajor } = require('../../lib/core/util')

if (nodeMajor < 18) {
  skip('websockets are not supported in node < v18')
  process.exit()
}

const { ByteParser } = require('../../lib/websocket/receiver')
const { kController, kResponse } = require('../../lib/websocket/symbols')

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
