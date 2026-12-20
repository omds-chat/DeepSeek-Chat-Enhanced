/**
 * 离线用例：公开证书夹具解析、证书链校验，以及无需私钥的 CRL 判定。
 * 仓库没有公开 CRL 或真实 CRL 签名材料；CRL 验签通过分支仅用桩验证编排。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import type { Certificate, CertificateRevocationList } from 'pkijs'
import {
  ensurePkijsEngine,
  isRevoked,
  parseCertificate,
  parseCrl,
  summarizeCrl,
  verifyCertificateChain,
  verifyCertificateChainWithCrl,
  verifyCrl,
} from './x509.js'

const CERTS_URL = new URL('../../../../../certs/', import.meta.url)
const readCertificatePem = (path: string): string => readFileSync(new URL(path, CERTS_URL), 'utf8')
const ROOT_PEM = readCertificatePem('ds-chat/ds-chat-root-ca.crt')
const PAGES_EEC_PEM = readCertificatePem('ds-chat-pages/ds-chat-pages-eec.crt')
const INNER_EEC_PEM = readCertificatePem('dsc-inner-plugin/dsc-inner-plugin-eec.crt')

const BASIC_CONSTRAINTS_OID = '2.5.29.19'
const KEY_USAGE_OID = '2.5.29.15'
const FIXED_NOW = new Date('2030-01-01T00:00:00.000Z')
const ROOT_NOT_BEFORE = '2026-11-20T05:43:45.000Z'
const ROOT_NOT_AFTER = '2036-11-17T05:43:45.000Z'
const PAGES_NOT_BEFORE = '2026-11-20T07:17:10.000Z'
const PAGES_NOT_AFTER = '2036-11-17T07:17:10.000Z'
const CRL_THIS_UPDATE = new Date('2030-01-01T00:00:00.000Z')
const CRL_NEXT_UPDATE = new Date('2030-02-01T00:00:00.000Z')

type Asn1View<T> = { valueBlock?: T }
type IntegerBlockView = { valueHexView?: Uint8Array }
type BasicConstraintsView = { cA?: unknown }
type CrlVerifyStub = (parameters?: { issuerCertificate?: Certificate }) => Promise<boolean>
type CrlStubOptions = {
  issuer: Certificate['issuer']
  thisUpdate?: Date
  nextUpdate?: Date | null
  revokedSerials?: ReadonlyArray<ReadonlyArray<number>>
  verify?: CrlVerifyStub
}

const rootCertificate = (): Certificate => {
  const certificate = parseCertificate(ROOT_PEM)
  assert.ok(certificate)
  return certificate
}

const pagesEecCertificate = (): Certificate => {
  const certificate = parseCertificate(PAGES_EEC_PEM)
  assert.ok(certificate)
  return certificate
}

const innerEecCertificate = (): Certificate => {
  const certificate = parseCertificate(INNER_EEC_PEM)
  assert.ok(certificate)
  return certificate
}

const nameEntries = (name: Certificate['subject']): Record<string, string> => {
  const entries: Record<string, string> = {}
  for (const attribute of name.typesAndValues) {
    const value = (attribute.value as unknown as Asn1View<{ value?: unknown }>).valueBlock?.value
    assert.equal(typeof value, 'string')
    entries[attribute.type] = value as string
  }
  return entries
}

const basicConstraintsOf = (certificate: Certificate): BasicConstraintsView | undefined => {
  const extension = certificate.extensions?.find((item) => item.extnID === BASIC_CONSTRAINTS_OID)
  return extension?.parsedValue as unknown as BasicConstraintsView | undefined
}

const keyUsageBytesOf = (certificate: Certificate): Uint8Array | undefined => {
  const extension = certificate.extensions?.find((item) => item.extnID === KEY_USAGE_OID)
  const view = extension?.parsedValue as unknown as Asn1View<IntegerBlockView> | undefined
  return view?.valueBlock?.valueHexView
}

const serialBytesOf = (certificate: Certificate): Uint8Array => {
  const view = certificate.serialNumber as unknown as Asn1View<IntegerBlockView>
  const bytes = view.valueBlock?.valueHexView
  assert.ok(bytes)
  return bytes
}

const signatureBytesOf = (certificate: Certificate): Uint8Array => {
  const view = certificate.signatureValue as unknown as Asn1View<IntegerBlockView>
  const bytes = view.valueBlock?.valueHexView
  assert.ok(bytes)
  return bytes
}

const upperHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()

const serialNode = (bytes: ReadonlyArray<number>): Asn1View<IntegerBlockView> => ({
  valueBlock: { valueHexView: Uint8Array.from(bytes) },
})

const certificateWithSerial = (bytes: ReadonlyArray<number>): Certificate =>
  ({ serialNumber: serialNode(bytes) }) as unknown as Certificate

const crlObject = ({
  issuer,
  thisUpdate = CRL_THIS_UPDATE,
  nextUpdate = CRL_NEXT_UPDATE,
  revokedSerials = [],
  verify = async () => false,
}: CrlStubOptions): CertificateRevocationList => {
  const value: Record<string, unknown> = {
    issuer,
    thisUpdate: { value: thisUpdate },
    revokedCertificates: revokedSerials.map((bytes) => ({ userCertificate: serialNode(bytes) })),
    verify,
  }
  if (nextUpdate !== null) {
    value.nextUpdate = { value: nextUpdate }
  }
  return value as unknown as CertificateRevocationList
}

before(() => {
  assert.equal(ensurePkijsEngine(), true)
})

test('ensurePkijsEngine 在 Node WebCrypto 环境中幂等返回 true', () => {
  assert.equal(ensurePkijsEngine(), true)
  assert.equal(ensurePkijsEngine(), true)
})

test('parseCertificate 解析公开根证书与 EEC 的主体、有效期、CA 标志、keyUsage 和序列号', () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  assert.deepEqual(nameEntries(root.subject), {
    '2.5.4.10': 'omds-chat',
    '2.5.4.3': 'DeepSeek-Chat-Enhanced ROOT CA',
  })
  assert.deepEqual(nameEntries(eec.subject), {
    '2.5.4.10': 'omds-chat',
    '2.5.4.3': 'DeepSeek-Chat-Enhanced Pages',
  })
  assert.equal(root.issuer.isEqual(root.subject), true)
  assert.equal(eec.issuer.isEqual(root.subject), true)
  assert.equal(eec.subject.isEqual(root.subject), false)
  assert.equal(root.notBefore.value.toISOString(), ROOT_NOT_BEFORE)
  assert.equal(root.notAfter.value.toISOString(), ROOT_NOT_AFTER)
  assert.equal(eec.notBefore.value.toISOString(), PAGES_NOT_BEFORE)
  assert.equal(eec.notAfter.value.toISOString(), PAGES_NOT_AFTER)
  assert.equal(basicConstraintsOf(root)?.cA, true)
  assert.equal(basicConstraintsOf(eec)?.cA, false)
  assert.deepEqual(Array.from(keyUsageBytesOf(root) ?? []), [0x06])
  assert.deepEqual(Array.from(keyUsageBytesOf(eec) ?? []), [0x80])
  assert.equal(upperHex(serialBytesOf(root)), '6F97838DC057817E055FBFC83E5AE6EB51FDE5FE')
  assert.equal(upperHex(serialBytesOf(eec)), '12041E9F6E8536C8BFF6777558991A37810049A5')
})

test('parseCertificate 对空串、畸形 PEM、错误标签和非证书 DER 返回 null', () => {
  const cases: Array<[string, string]> = [
    ['空串', ''],
    ['普通文本', 'not a certificate'],
    ['只有开头标记', '-----BEGIN CERTIFICATE-----\n'],
    ['缺少结束标记', ROOT_PEM.replace('-----END CERTIFICATE-----', '')],
    ['标签错误', ROOT_PEM.replaceAll('CERTIFICATE', 'PUBLIC KEY')],
    ['非法 Base64', '-----BEGIN CERTIFICATE-----\n***\n-----END CERTIFICATE-----'],
    ['截断的 Base64', '-----BEGIN CERTIFICATE-----\nQUJ\n-----END CERTIFICATE-----'],
    [
      '非证书 DER',
      `-----BEGIN CERTIFICATE-----\n${Buffer.from('not a certificate').toString('base64')}\n-----END CERTIFICATE-----`,
    ],
  ]
  for (const [label, pem] of cases) {
    assert.equal(parseCertificate(pem), null, label)
  }
})

test('verifyCertificateChain 对公开根证书与 EEC 在固定有效时刻通过', async () => {
  const verdict = await verifyCertificateChain(rootCertificate(), pagesEecCertificate(), FIXED_NOW)
  assert.deepEqual(verdict, { ok: true })
})

test('verifyCertificateChain 将有效期端点按闭区间处理', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date(PAGES_NOT_BEFORE)),
    { ok: true }
  )
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date(ROOT_NOT_AFTER)),
    { ok: true }
  )
  /* 公开根证书先于 EEC 过期；仅延长内存中根的 notAfter 以覆盖 EEC 的到期端点。 */
  root.notAfter.value = new Date('2036-11-18T00:00:00.000Z')
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date(PAGES_NOT_AFTER)),
    { ok: true }
  )
})

test('verifyCertificateChain 在根证书或 EEC 尚未生效、已过期时返回对应失败', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date('2026-11-20T05:43:44.999Z')),
    { ok: false, reason: '根证书不在有效期内' }
  )
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date('2026-11-20T06:00:00.000Z')),
    { ok: false, reason: 'EEC 不在有效期内' }
  )
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date('2036-11-17T05:43:45.001Z')),
    { ok: false, reason: '根证书不在有效期内' }
  )
  /* 公开根证书先到期；仅延长内存中根的 notAfter 以触达 EEC 过期分支。 */
  root.notAfter.value = new Date('2036-11-18T00:00:00.000Z')
  assert.deepEqual(
    await verifyCertificateChain(root, eec, new Date('2036-11-17T07:17:10.001Z')),
    { ok: false, reason: 'EEC 不在有效期内' }
  )
})

test('verifyCertificateChain 拒绝 CA:FALSE 或未声明 basicConstraints 的根证书', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  const constraints = basicConstraintsOf(root)
  assert.ok(constraints)
  constraints.cA = false
  assert.deepEqual(await verifyCertificateChain(root, eec, FIXED_NOW), {
    ok: false,
    reason: '根证书未声明 basicConstraints CA:TRUE',
  })
  const noConstraints = rootCertificate()
  noConstraints.extensions = noConstraints.extensions?.filter((item) => item.extnID !== BASIC_CONSTRAINTS_OID)
  assert.deepEqual(await verifyCertificateChain(noConstraints, eec, FIXED_NOW), {
    ok: false,
    reason: '根证书未声明 basicConstraints CA:TRUE',
  })
})

test('verifyCertificateChain 拒绝声明 CA:TRUE 的 EEC', async () => {
  const eec = pagesEecCertificate()
  const constraints = basicConstraintsOf(eec)
  assert.ok(constraints)
  constraints.cA = true
  assert.deepEqual(await verifyCertificateChain(rootCertificate(), eec, FIXED_NOW), {
    ok: false,
    reason: 'EEC 必须是终端证书，不能声明 CA:TRUE',
  })
})

test('verifyCertificateChain 拒绝 keyUsage 不含 digitalSignature 的 EEC', async () => {
  const eec = pagesEecCertificate()
  const keyUsage = keyUsageBytesOf(eec)
  assert.ok(keyUsage)
  assert.equal(keyUsage.length > 0, true)
  keyUsage[0] = 0x06
  assert.deepEqual(await verifyCertificateChain(rootCertificate(), eec, FIXED_NOW), {
    ok: false,
    reason: 'EEC 的 keyUsage 不含 digitalSignature',
  })
})

test('verifyCertificateChain 拒绝由不匹配的公开证书充当签发者', async () => {
  const wrongRoot = pagesEecCertificate()
  assert.deepEqual(await verifyCertificateChain(wrongRoot, innerEecCertificate(), FIXED_NOW), {
    ok: false,
    reason: 'EEC 的签发者与根证书主体不一致',
  })
})

test('verifyCertificateChain 拒绝签名被篡改的 EEC', async () => {
  const eec = pagesEecCertificate()
  const signature = signatureBytesOf(eec)
  assert.equal(signature.length > 0, true)
  signature[signature.length - 1] = signature[signature.length - 1] ^ 0xff
  assert.deepEqual(await verifyCertificateChain(rootCertificate(), eec, FIXED_NOW), {
    ok: false,
    reason: 'EEC 的签名无法用根证书公钥验证',
  })
})

test('verifyCertificateChain 在内存替换根证书公钥后拒绝签名', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  root.subjectPublicKeyInfo = innerEecCertificate().subjectPublicKeyInfo
  assert.deepEqual(await verifyCertificateChain(root, eec, FIXED_NOW), {
    ok: false,
    reason: 'EEC 的签名无法用根证书公钥验证',
  })
})

test('parseCrl 对空串、畸形 PEM、标签不匹配和非 CRL DER 返回 null', () => {
  const cases: Array<[string, string]> = [
    ['空串', ''],
    ['普通文本', 'not a CRL'],
    ['缺少开头标记', 'QUJD\n-----END X509 CRL-----'],
    ['缺少结束标记', '-----BEGIN X509 CRL-----\nQUJD\n'],
    ['证书 PEM 的标签不匹配', ROOT_PEM],
    ['证书 DER 套用 CRL 标签', ROOT_PEM.replaceAll('CERTIFICATE', 'X509 CRL')],
    ['非法 Base64', '-----BEGIN X509 CRL-----\n***\n-----END X509 CRL-----'],
    [
      '非 CRL 的 DER',
      `-----BEGIN X509 CRL-----\n${Buffer.from('not a crl').toString('base64')}\n-----END X509 CRL-----`,
    ],
  ]
  for (const [label, pem] of cases) {
    assert.equal(parseCrl(pem), null, label)
  }
})

test('summarizeCrl 归一化吊销序列号并返回更新时间', () => {
  const crl = crlObject({
    issuer: rootCertificate().subject,
    revokedSerials: [[0x00, 0x00, 0x12, 0x34], [0x00, 0x00, 0x0a], [0x00], []],
  })
  assert.deepEqual(summarizeCrl(crl), {
    revoked: ['1234', '0A', '00'],
    thisUpdate: CRL_THIS_UPDATE,
    nextUpdate: CRL_NEXT_UPDATE,
  })
})

test('summarizeCrl 对缺失的吊销列表和 nextUpdate 返回空数组与 null', () => {
  const crl = crlObject({ issuer: rootCertificate().subject, nextUpdate: null })
  delete crl.revokedCertificates
  assert.deepEqual(summarizeCrl(crl), {
    revoked: [],
    thisUpdate: CRL_THIS_UPDATE,
    nextUpdate: null,
  })
})

test('isRevoked 归一化两端序列号并区分命中、未命中与空序列号', () => {
  const issuer = rootCertificate().subject
  const eec = pagesEecCertificate()
  const eecCrl = crlObject({
    issuer,
    revokedSerials: [[0x00, ...serialBytesOf(eec)], [0x00, 0x00, 0x7f]],
  })
  assert.equal(isRevoked(eec, eecCrl), true)
  assert.equal(isRevoked(certificateWithSerial([0x7f]), eecCrl), true)
  assert.equal(isRevoked(certificateWithSerial([0x12, 0x35]), eecCrl), false)
  const zeroPaddedCertificate = certificateWithSerial([0x00, 0x00, 0x12, 0x34])
  const plainCrl = crlObject({ issuer, revokedSerials: [[0x12, 0x34]] })
  assert.equal(isRevoked(zeroPaddedCertificate, plainCrl), true)
  assert.equal(isRevoked(certificateWithSerial([]), crlObject({ issuer, revokedSerials: [[]] })), false)
})

test('isRevoked 在 CRL 缺少 revokedCertificates 时返回 false', () => {
  const crl = crlObject({
    issuer: rootCertificate().subject,
    revokedSerials: [[0x00, 0x12, 0x34]],
  })
  delete crl.revokedCertificates
  assert.equal(isRevoked(certificateWithSerial([0x12, 0x34]), crl), false)
})

test('verifyCrl 拒绝 keyUsage 不含 cRLSign 的根证书', async () => {
  const eecWithoutCrlSign = pagesEecCertificate()
  const crl = crlObject({ issuer: eecWithoutCrlSign.subject })
  assert.deepEqual(await verifyCrl(crl, eecWithoutCrlSign, FIXED_NOW), {
    ok: false,
    reason: '根证书的 keyUsage 不含 cRLSign，不能签发吊销列表',
  })
})

test('verifyCrl 拒绝 issuer 与根证书 subject 不一致的 CRL', async () => {
  const root = rootCertificate()
  const crl = crlObject({ issuer: pagesEecCertificate().subject })
  assert.deepEqual(await verifyCrl(crl, root, FIXED_NOW), {
    ok: false,
    reason: 'CRL 的签发者与根证书主体不一致',
  })
})

test('verifyCrl 拒绝未声明 nextUpdate 的 CRL', async () => {
  const root = rootCertificate()
  const crl = crlObject({ issuer: root.subject, nextUpdate: null })
  assert.deepEqual(await verifyCrl(crl, root, FIXED_NOW), {
    ok: false,
    reason: 'CRL 未声明下次更新时间，无法判断是否过期',
  })
})

test('verifyCrl 在固定 now 早于 thisUpdate 或晚于 nextUpdate 时拒绝', async () => {
  const root = rootCertificate()
  const crl = crlObject({ issuer: root.subject })
  assert.deepEqual(await verifyCrl(crl, root, new Date(CRL_THIS_UPDATE.getTime() - 1)), {
    ok: false,
    reason: 'CRL 尚未生效',
  })
  assert.deepEqual(await verifyCrl(crl, root, new Date(CRL_NEXT_UPDATE.getTime() + 1)), {
    ok: false,
    reason: 'CRL 已过期',
  })
})

test('verifyCrl 将验签桩返回 false 或抛错收敛为签名失败并传入根证书', async () => {
  const root = rootCertificate()
  let received: { issuerCertificate?: Certificate } | undefined
  const rejected = crlObject({
    issuer: root.subject,
    verify: async (parameters) => {
      received = parameters
      return false
    },
  })
  assert.deepEqual(await verifyCrl(rejected, root, CRL_THIS_UPDATE), {
    ok: false,
    reason: 'CRL 的签名无法用根证书公钥验证',
  })
  assert.equal(received?.issuerCertificate, root)
  const throwing = crlObject({
    issuer: root.subject,
    verify: async () => {
      throw new Error('stub CRL verify failure')
    },
  })
  assert.deepEqual(await verifyCrl(throwing, root, CRL_NEXT_UPDATE), {
    ok: false,
    reason: 'CRL 的签名无法用根证书公钥验证',
  })
})

test('verifyCrl 在验签桩认可且时间窗口命中时通过', async () => {
  const root = rootCertificate()
  const crl = crlObject({ issuer: root.subject, verify: async () => true })
  assert.deepEqual(await verifyCrl(crl, root, FIXED_NOW), { ok: true })
})

test('verifyCertificateChainWithCrl 的 null CRL 与链校验结论一致', async () => {
  for (const now of [FIXED_NOW, new Date('2036-11-17T05:43:45.001Z')]) {
    const root = rootCertificate()
    const eec = pagesEecCertificate()
    assert.deepEqual(
      await verifyCertificateChainWithCrl(root, eec, null, now),
      await verifyCertificateChain(root, eec, now)
    )
  }
})

test('verifyCertificateChainWithCrl 在链失败时优先返回链结论', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  const malformedCrl = crlObject({ issuer: root.subject, nextUpdate: null })
  const expiredNow = new Date('2036-11-17T05:43:45.001Z')
  assert.deepEqual(
    await verifyCertificateChainWithCrl(root, eec, malformedCrl, expiredNow),
    await verifyCertificateChain(root, eec, expiredNow)
  )
})

test('verifyCertificateChainWithCrl 对无效 CRL 返回 CRL 失败而不标记吊销', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  const invalidCrl = crlObject({
    issuer: root.subject,
    nextUpdate: null,
    revokedSerials: [[...serialBytesOf(eec)]],
  })
  assert.deepEqual(await verifyCertificateChainWithCrl(root, eec, invalidCrl, FIXED_NOW), {
    ok: false,
    reason: 'CRL 未声明下次更新时间，无法判断是否过期',
  })
})

test('verifyCertificateChainWithCrl 在验签桩认可 CRL 时拒绝已吊销的 EEC', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  const revokedCrl = crlObject({
    issuer: root.subject,
    revokedSerials: [[0x00, ...serialBytesOf(eec)]],
    verify: async () => true,
  })
  assert.deepEqual(await verifyCertificateChainWithCrl(root, eec, revokedCrl, FIXED_NOW), {
    ok: false,
    reason: 'EEC 证书已被吊销',
    revoked: true,
  })
})

test('verifyCertificateChainWithCrl 在验签桩认可 CRL 且序列号未命中时通过', async () => {
  const root = rootCertificate()
  const eec = pagesEecCertificate()
  const cleanCrl = crlObject({
    issuer: root.subject,
    revokedSerials: [[0xde, 0xad]],
    verify: async () => true,
  })
  assert.deepEqual(await verifyCertificateChainWithCrl(root, eec, cleanCrl, FIXED_NOW), { ok: true })
})
