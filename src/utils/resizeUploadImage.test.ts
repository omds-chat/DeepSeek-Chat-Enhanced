/**
 * 离线用例：上传图片缩放阈值、画布缩放、编码类型、文件名与失败清理。
 * 用可还原的 Image/document/URL 全局桩在 Node 中走真实工具函数。
 */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { isUploadImageOversized, resizeUploadImage } from './resizeUploadImage.js'

type ImageSpec = {
  width: number
  height: number
  decode?: () => Promise<void>
}

type DrawCall = {
  image: unknown
  x: number
  y: number
  width: number
  height: number
}

type ToBlobCall = {
  type?: string
  quality?: number
}

type BlobCallback = (blob: Blob | null) => void

type ToBlobHandler = (callback: BlobCallback, type?: string, quality?: number) => void

type DomConfig = {
  image: ImageSpec
  contextAvailable: boolean
  toBlob: ToBlobHandler
}

const ENCODED_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const defaultToBlob: ToBlobHandler = (callback, type) => {
  const blob = new Blob([ENCODED_BYTES], { type: type ?? 'application/octet-stream' })
  queueMicrotask(() => callback(blob))
}

const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image')
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

const restore = (target: object, name: PropertyKey, descriptor: PropertyDescriptor | undefined) => {
  if (descriptor) {
    Object.defineProperty(target, name, descriptor)
  } else {
    Reflect.deleteProperty(target, name)
  }
}

afterEach(() => {
  restore(globalThis, 'Image', originalImage)
  restore(globalThis, 'document', originalDocument)
  restore(URL, 'createObjectURL', originalCreateObjectURL)
  restore(URL, 'revokeObjectURL', originalRevokeObjectURL)
})

const installDom = (initial: Partial<DomConfig> = {}) => {
  const config: DomConfig = {
    image: { width: 0, height: 0 },
    contextAvailable: true,
    toBlob: defaultToBlob,
    ...initial,
  }
  const images: Array<{
    src: string
    naturalWidth: number
    naturalHeight: number
    decode: () => Promise<void>
  }> = []
  const createdElements: string[] = []
  const createdBlobs: Blob[] = []
  const createdUrls: string[] = []
  const revokedUrls: string[] = []

  class StubCanvas {
    width = 0
    height = 0
    readonly contextCalls: string[] = []
    readonly drawCalls: DrawCall[] = []
    readonly toBlobCalls: ToBlobCall[] = []

    getContext(kind: string) {
      this.contextCalls.push(kind)
      if (!config.contextAvailable) {
        return null
      }
      return {
        drawImage: (image: unknown, x: number, y: number, width: number, height: number) => {
          this.drawCalls.push({ image, x, y, width, height })
        },
      }
    }

    toBlob(callback: BlobCallback, type?: string, quality?: number) {
      this.toBlobCalls.push({ type, quality })
      config.toBlob(callback, type, quality)
    }
  }

  const canvases: StubCanvas[] = []

  function StubImage() {
    const spec = config.image
    const image = {
      src: '',
      naturalWidth: spec.width,
      naturalHeight: spec.height,
      decode: spec.decode ?? (() => Promise.resolve()),
    }
    images.push(image)
    return image
  }

  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: StubImage,
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      createElement: (tagName: string) => {
        createdElements.push(tagName)
        if (tagName !== 'canvas') {
          throw new Error('unexpected element: ' + tagName)
        }
        const canvas = new StubCanvas()
        canvases.push(canvas)
        return canvas
      },
    },
  })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: (blob: Blob) => {
      createdBlobs.push(blob)
      const url = 'blob:test-' + createdUrls.length
      createdUrls.push(url)
      return url
    },
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (url: string) => {
      revokedUrls.push(url)
    },
  })

  return { config, images, canvases, createdElements, createdBlobs, createdUrls, revokedUrls }
}

const fileOf = (name: string, type: string, lastModified = 1700000000000): File =>
  new File([new Uint8Array([1, 2, 3])], name, { type, lastModified })

test('isUploadImageOversized 以 4096 为长边阈值判断', async () => {
  const dom = installDom()
  const cases = [
    { width: 4096, height: 4096, expected: false },
    { width: 4096, height: 1, expected: false },
    { width: 4097, height: 1, expected: true },
    { width: 1, height: 4097, expected: true },
    { width: 4096, height: 4097, expected: true },
  ]
  const blob = new Blob(['image'])
  for (const { width, height, expected } of cases) {
    dom.config.image = { width, height }
    assert.equal(await isUploadImageOversized(blob), expected, width + 'x' + height)
  }
  assert.equal(dom.images.length, cases.length)
  assert.equal(dom.createdBlobs.length, cases.length)
  assert.ok(dom.createdBlobs.every((item) => item === blob))
  assert.deepEqual(
    dom.images.map((image) => image.src),
    dom.createdUrls
  )
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
  assert.equal(dom.canvases.length, 0)
})

test('resizeUploadImage 在长边不超过 4096 时返回同一 File 且不创建 canvas', async () => {
  const dom = installDom()
  const file = fileOf('photo.png', 'image/png', 123)
  for (const { width, height } of [
    { width: 4096, height: 4096 },
    { width: 4096, height: 1 },
    { width: 100, height: 50 },
  ]) {
    dom.config.image = { width, height }
    assert.equal(await resizeUploadImage(file), file)
  }
  assert.equal(dom.images.length, 3)
  assert.equal(dom.canvases.length, 0)
  assert.equal(dom.createdElements.length, 0)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 对超限横图和竖图按比例四舍五入缩放', async () => {
  const dom = installDom()
  const cases = [
    { width: 5000, height: 3000, expectedWidth: 4096, expectedHeight: 2458 },
    { width: 3000, height: 5000, expectedWidth: 2458, expectedHeight: 4096 },
    { width: 8192, height: 2048, expectedWidth: 4096, expectedHeight: 1024 },
  ]
  for (const [index, { width, height, expectedWidth, expectedHeight }] of cases.entries()) {
    dom.config.image = { width, height }
    const file = fileOf('photo.png', 'image/png', 1700000000000 + index)
    const result = await resizeUploadImage(file)
    assert.notEqual(result, file)
    const canvas = dom.canvases[index]
    const call = canvas.drawCalls[0]
    assert.equal(call.image, dom.images[index])
    assert.equal(call.x, 0)
    assert.equal(call.y, 0)
    assert.equal(call.width, expectedWidth)
    assert.equal(call.height, expectedHeight)
    assert.deepEqual(canvas.contextCalls, ['2d'])
    assert.deepEqual(canvas.toBlobCalls, [{ type: 'image/png', quality: 1 }])
    assert.equal(canvas.width, 0)
    assert.equal(canvas.height, 0)
    assert.equal(dom.createdElements[index], 'canvas')
  }
  assert.equal(dom.canvases.length, cases.length)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 对极细长图的短边至少保留 1 像素', async () => {
  const dom = installDom()
  const cases = [
    { width: 10000, height: 1, expectedWidth: 4096, expectedHeight: 1 },
    { width: 1, height: 10000, expectedWidth: 1, expectedHeight: 4096 },
  ]
  for (const [index, { width, height, expectedWidth, expectedHeight }] of cases.entries()) {
    dom.config.image = { width, height }
    const result = await resizeUploadImage(fileOf('thin.png', 'image/png'))
    const canvas = dom.canvases[index]
    assert.equal(canvas.drawCalls[0].width, expectedWidth)
    assert.equal(canvas.drawCalls[0].height, expectedHeight)
    assert.equal(canvas.width, 0)
    assert.equal(canvas.height, 0)
    assert.equal(result.type, 'image/png')
  }
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 保留 JPEG/WebP，其它类型请求 PNG，并生成对应的文件名、type 与 lastModified', async () => {
  const dom = installDom({ image: { width: 5000, height: 3000 } })
  const cases = [
    {
      name: 'photo.jpeg',
      type: 'image/jpeg',
      requested: 'image/jpeg',
      outputName: 'photo.jpg',
      outputType: 'image/jpeg',
    },
    {
      name: 'my.photo.JPG',
      type: 'image/jpeg',
      requested: 'image/jpeg',
      outputName: 'my.photo.jpg',
      outputType: 'image/jpeg',
    },
    {
      name: 'diagram.webp',
      type: 'image/webp',
      requested: 'image/webp',
      outputName: 'diagram.webp',
      outputType: 'image/webp',
    },
    {
      name: 'shot.png',
      type: 'image/png',
      requested: 'image/png',
      outputName: 'shot.png',
      outputType: 'image/png',
    },
    {
      name: 'anim.gif',
      type: 'image/gif',
      requested: 'image/png',
      outputName: 'anim.png',
      outputType: 'image/png',
    },
    {
      name: 'avatar',
      type: '',
      requested: 'image/png',
      outputName: 'avatar.png',
      outputType: 'image/png',
    },
  ]
  for (const [index, item] of cases.entries()) {
    const lastModified = 1700000000000 + index
    const input = new File([new Uint8Array([1, 2, 3])], item.name, {
      type: item.type,
      lastModified,
    })
    const result = await resizeUploadImage(input)
    assert.ok(result instanceof File)
    assert.notEqual(result, input)
    assert.equal(result.name, item.outputName)
    assert.equal(result.type, item.outputType)
    assert.equal(result.lastModified, lastModified)
    assert.deepEqual(dom.canvases[index].toBlobCalls, [{ type: item.requested, quality: 1 }])
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), ENCODED_BYTES)
  }
  assert.equal(dom.canvases.length, cases.length)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 在编码结果回退为 PNG 时按实际 blob.type 命名并设置类型', async () => {
  const dom = installDom({ image: { width: 5000, height: 3000 } })
  dom.config.toBlob = (callback) => {
    queueMicrotask(() => callback(new Blob([ENCODED_BYTES], { type: 'image/png' })))
  }
  const lastModified = 123456789
  const input = new File([new Uint8Array([1])], 'photo.jpeg', {
    type: 'image/jpeg',
    lastModified,
  })
  const result = await resizeUploadImage(input)
  assert.deepEqual(dom.canvases[0].toBlobCalls, [{ type: 'image/jpeg', quality: 1 }])
  assert.equal(result.name, 'photo.png')
  assert.equal(result.type, 'image/png')
  assert.equal(result.lastModified, lastModified)
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), ENCODED_BYTES)
})

test('resizeUploadImage 在 toBlob 返回 null 时以 Cannot encode image 拒绝并清零 canvas', async () => {
  const dom = installDom({ image: { width: 5000, height: 3000 } })
  dom.config.toBlob = (callback) => {
    queueMicrotask(() => callback(null))
  }
  const file = fileOf('photo.png', 'image/png', 123)
  await assert.rejects(resizeUploadImage(file), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'Cannot encode image')
    return true
  })
  const canvas = dom.canvases[0]
  assert.equal(canvas.drawCalls.length, 1)
  assert.equal(canvas.toBlobCalls.length, 1)
  assert.equal(canvas.width, 0)
  assert.equal(canvas.height, 0)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 在 getContext 返回 null 时以 Cannot resize image 拒绝并清零 canvas', async () => {
  const dom = installDom({
    image: { width: 5000, height: 3000 },
    contextAvailable: false,
  })
  const file = fileOf('photo.png', 'image/png')
  await assert.rejects(resizeUploadImage(file), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'Cannot resize image')
    return true
  })
  const canvas = dom.canvases[0]
  assert.deepEqual(canvas.contextCalls, ['2d'])
  assert.equal(canvas.drawCalls.length, 0)
  assert.equal(canvas.toBlobCalls.length, 0)
  assert.equal(canvas.width, 0)
  assert.equal(canvas.height, 0)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 对已中止 signal 立即拒绝且不产生 DOM 副作用', async () => {
  const dom = installDom({ image: { width: 5000, height: 3000 } })
  const file = fileOf('photo.png', 'image/png')
  const reason = new Error('aborted before start')
  const controller = new AbortController()
  controller.abort(reason)
  await assert.rejects(resizeUploadImage(file, controller.signal), (error: unknown) => {
    assert.equal(error, reason)
    return true
  })
  assert.equal(dom.images.length, 0)
  assert.equal(dom.createdBlobs.length, 0)
  assert.equal(dom.createdUrls.length, 0)
  assert.equal(dom.revokedUrls.length, 0)
  assert.equal(dom.canvases.length, 0)
  assert.equal(dom.createdElements.length, 0)

  const defaultController = new AbortController()
  defaultController.abort()
  await assert.rejects(resizeUploadImage(file, defaultController.signal), (error: unknown) => {
    assert.ok(error instanceof DOMException)
    assert.equal(error.name, 'AbortError')
    return true
  })
  assert.equal(dom.images.length, 0)
  assert.equal(dom.canvases.length, 0)
})

test('resizeUploadImage 在解码期间中止 signal 时拒绝并撤销对象 URL，不创建 canvas', async () => {
  const controller = new AbortController()
  const reason = new Error('aborted during decode')
  const dom = installDom({
    image: {
      width: 5000,
      height: 3000,
      decode: () => {
        controller.abort(reason)
        return Promise.resolve()
      },
    },
  })
  const file = fileOf('photo.png', 'image/png')
  await assert.rejects(resizeUploadImage(file, controller.signal), (error: unknown) => {
    assert.equal(error, reason)
    return true
  })
  assert.equal(dom.images.length, 1)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
  assert.equal(dom.canvases.length, 0)
  assert.equal(dom.createdElements.length, 0)
})

test('resizeUploadImage 在编码期间中止 signal 时拒绝并清零 canvas', async () => {
  const controller = new AbortController()
  const reason = new Error('aborted during encoding')
  const dom = installDom({ image: { width: 5000, height: 3000 } })
  dom.config.toBlob = (callback, type) => {
    controller.abort(reason)
    queueMicrotask(() => callback(new Blob([ENCODED_BYTES], { type: type ?? 'image/png' })))
  }
  const file = fileOf('photo.png', 'image/png')
  await assert.rejects(resizeUploadImage(file, controller.signal), (error: unknown) => {
    assert.equal(error, reason)
    return true
  })
  const canvas = dom.canvases[0]
  assert.equal(canvas.drawCalls.length, 1)
  assert.equal(canvas.toBlobCalls.length, 1)
  assert.equal(canvas.width, 0)
  assert.equal(canvas.height, 0)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
})

test('resizeUploadImage 在解码失败时仍撤销对象 URL 且不创建 canvas', async () => {
  const decodeError = new Error('decode failed')
  const dom = installDom({
    image: { width: 5000, height: 3000, decode: () => Promise.reject(decodeError) },
  })
  const file = fileOf('photo.png', 'image/png')
  await assert.rejects(resizeUploadImage(file), (error: unknown) => {
    assert.equal(error, decodeError)
    return true
  })
  assert.equal(dom.images.length, 1)
  assert.equal(dom.createdUrls.length, 1)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
  assert.equal(dom.canvases.length, 0)
  assert.equal(dom.createdElements.length, 0)
})

test('isUploadImageOversized 在解码失败时仍撤销对象 URL', async () => {
  const decodeError = new Error('decode failed')
  const dom = installDom({
    image: { width: 5000, height: 3000, decode: () => Promise.reject(decodeError) },
  })
  await assert.rejects(isUploadImageOversized(new Blob(['image'])), (error: unknown) => {
    assert.equal(error, decodeError)
    return true
  })
  assert.equal(dom.images.length, 1)
  assert.equal(dom.createdUrls.length, 1)
  assert.deepEqual(dom.revokedUrls, dom.createdUrls)
  assert.equal(dom.canvases.length, 0)
})
