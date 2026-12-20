/**
 * 离线用例：SSE 文本帧与字节流的分行、字段累积、结束策略及中止释放。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ServerSentEventDecoder, readServerSentEvents } from './sse.js'

type ObservedEvent = { event: string; data: string; lastEventId: string }

const collect = async (
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): Promise<{ events: ObservedEvent[]; error: unknown }> => {
  const events: ObservedEvent[] = []
  let error: unknown
  try {
    for await (const event of readServerSentEvents(stream, signal)) {
      events.push(event)
    }
  } catch (cause) {
    error = cause
  }
  return { events, error }
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

test('LF、CRLF 与 CR 分行行为一致，分片跨行时也能逐帧派发', () => {
  const expected = [
    { event: 'message', data: 'first', lastEventId: '' },
    { event: 'message', data: 'second', lastEventId: '' },
  ]
  const frames = [
    'data: first\n\ndata: second\n\n',
    'data: first\r\n\r\ndata: second\r\n\r\n',
    'data: first\r\rdata: second\r\r',
  ]
  for (const frame of frames) {
    const decoder = new ServerSentEventDecoder()
    assert.deepEqual([...decoder.push(frame), ...decoder.end()], expected, JSON.stringify(frame))
  }

  const decoder = new ServerSentEventDecoder()
  assert.deepEqual(decoder.push('data: fir'), [])
  assert.deepEqual(decoder.push('st\r\n\r\ndata: sec'), [
    { event: 'message', data: 'first', lastEventId: '' },
  ])
  assert.deepEqual(decoder.push('ond\n\n'), [
    { event: 'message', data: 'second', lastEventId: '' },
  ])
})

test('结尾 CR 在下次 push 与 end 中按完整换行处理', () => {
  const splitDecoder = new ServerSentEventDecoder()
  assert.deepEqual(splitDecoder.push('data: first\r'), [])
  assert.deepEqual(splitDecoder.push('\n\r\n'), [
    { event: 'message', data: 'first', lastEventId: '' },
  ])

  const endDecoder = new ServerSentEventDecoder()
  assert.deepEqual(endDecoder.push('data: second\r\n\r'), [])
  assert.deepEqual(endDecoder.end(), [
    { event: 'message', data: 'second', lastEventId: '' },
  ])
})

test('注释行忽略，data 多行合并，event/id 字段与 NUL 排除按规范生效', () => {
  const decoder = new ServerSentEventDecoder()
  const events = decoder.push([
    ': keep-alive',
    'id: keep\0secret',
    'id: event-1',
    'event: update',
    'data: first',
    'data:second',
    'retry: 1000',
    '',
    ': comment',
    '',
  ].join('\n'))
  assert.deepEqual(events, [{ event: 'update', data: 'first\nsecond', lastEventId: 'event-1' }])
  assert.deepEqual(decoder.push('data: next\n\n'), [
    { event: 'message', data: 'next', lastEventId: 'event-1' },
  ])
})

test('无 data 的空帧不派发，字段在派发后重置；end 丢弃未以空行结束的事件', () => {
  const decoder = new ServerSentEventDecoder()
  assert.deepEqual(decoder.push('event: notice\nid: event-2\n\n: ping\n\n'), [])
  assert.deepEqual(decoder.push('event: notice\ndata: pending\nid: event-3'), [])
  assert.deepEqual(decoder.end(), [])
  assert.deepEqual(decoder.push('data: after-reset\n\n'), [
    { event: 'message', data: 'after-reset', lastEventId: 'event-2' },
  ])
})

test('字节流分片、多字节 UTF-8 跨分片与结束尾帧均被正确解码', async () => {
  const chunks = [
    bytes(': ping\n'),
    bytes('data: 你'),
    bytes('好\r\n\r'),
    bytes('\nevent: update\ndata: 第一行\ndata: 第二行\n\nid: event-4\ndata: tail\n'),
  ]
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk)
      }
      controller.close()
    },
  })
  const { events, error } = await collect(stream)
  assert.equal(error, undefined)
  assert.deepEqual(events, [
    { event: 'message', data: '你好', lastEventId: '' },
    { event: 'update', data: '第一行\n第二行', lastEventId: '' },
  ])
})

test('abort 取消底层读取并释放 reader 锁，不遗留事件监听', async () => {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  let cancelReason: unknown = 'not-called'
  let cancelCalls = 0
  const stream = new ReadableStream<Uint8Array>({
    start(observed) {
      controller = observed
      controller.enqueue(encoder.encode('data: one\n\n'))
    },
    cancel(reason) {
      cancelCalls += 1
      cancelReason = reason
    },
  })
  const abortController = new AbortController()
  let addCalls = 0
  let removeCalls = 0
  const rawAdd = abortController.signal.addEventListener.bind(abortController.signal)
  const rawRemove = abortController.signal.removeEventListener.bind(abortController.signal)
  abortController.signal.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions | boolean
  ) => {
    addCalls += 1
    rawAdd(type, listener, options)
  }) as typeof abortController.signal.addEventListener
  abortController.signal.removeEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: EventListenerOptions | boolean
  ) => {
    removeCalls += 1
    rawRemove(type, listener, options)
  }) as typeof abortController.signal.removeEventListener

  const iterator = readServerSentEvents(stream, abortController.signal)
  const first = await iterator.next()
  assert.equal(first.done, false)
  assert.deepEqual(first.value, { event: 'message', data: 'one', lastEventId: '' })
  controller.enqueue(encoder.encode('data: two\n\n'))
  const reason = new Error('client-abort')
  abortController.abort(reason)

  assert.deepEqual(await iterator.next(), { value: undefined, done: true })
  assert.equal(cancelCalls, 1)
  assert.equal(cancelReason, reason)
  assert.equal(addCalls, 1)
  assert.equal(removeCalls, 1)
  assert.equal(stream.locked, false)
})

test('调用方提前退出迭代时取消读取并释放 reader 锁', async () => {
  let cancelCalls = 0
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('data: one\n\n'))
    },
    cancel() {
      cancelCalls += 1
    },
  })

  for await (const event of readServerSentEvents(stream)) {
    assert.equal(event.data, 'one')
    break
  }
  assert.equal(cancelCalls, 1)
  assert.equal(stream.locked, false)
})
