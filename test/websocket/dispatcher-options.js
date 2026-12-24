'use strict'

const { test } = require('tap')
const {
  Agent,
  BalancedPool,
  Client,
  MockAgent,
  Pool,
  ProxyAgent
} = require('../..')

const webSocket = { maxFragments: 8 }

const dispatchers = {
  Agent: () => new Agent({ webSocket }),
  Client: () => new Client('http://localhost', { webSocket }),
  Pool: () => new Pool('http://localhost', { webSocket }),
  BalancedPool: () => new BalancedPool('http://localhost', { webSocket }),
  ProxyAgent: () => new ProxyAgent({ uri: 'http://localhost', webSocket }),
  // Wrappers report the options of the dispatcher they wrap.
  MockAgent: () => new MockAgent({ webSocket }),
  'MockAgent({ agent })': () => new MockAgent({ agent: new Agent({ webSocket }) })
}

for (const [name, createDispatcher] of Object.entries(dispatchers)) {
  test(`${name} webSocketOptions.maxFragments is read correctly`, async (t) => {
    const dispatcher = createDispatcher()
    t.teardown(() => dispatcher.close())

    t.same(dispatcher.webSocketOptions, webSocket)
  })
}

test('webSocketOptions.maxFragments defaults to 131072', async (t) => {
  const agent = new Agent()
  t.teardown(() => agent.close())

  t.same(agent.webSocketOptions, { maxFragments: 131072 })
})

test('webSocketOptions.maxFragments can be disabled with 0', async (t) => {
  const agent = new Agent({ webSocket: { maxFragments: 0 } })
  t.teardown(() => agent.close())

  t.same(agent.webSocketOptions, { maxFragments: 0 })
})
