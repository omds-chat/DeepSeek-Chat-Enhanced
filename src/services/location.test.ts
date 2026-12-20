/**
 * 离线用例：地点规范化的地区白名单、CN 省市校验、原型键拒绝，以及省级数据导出与地区显示名。
 * 所有输入均为纯内存对象，不依赖浏览器存储或系统语言；地区名称只断言主要地区和港澳台固定覆盖名。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getRegionName, normalizeLocation, provinces, regionCodes } from './location.js'
import { cityNames, provinceNames, regionCodes as dataRegionCodes } from './locationData.js'

test('provinces 导出 34 个省级条目，字段与城市总数完整', () => {
  assert.equal(provinces.length, 34)
  assert.equal(provinces.length, Object.keys(provinceNames).length)
  assert.deepEqual(provinces.map((item) => item.code).sort(), Object.keys(provinceNames).sort())
  let cityCount = 0
  const exportedCities: string[] = []
  for (const province of provinces) {
    assert.deepEqual(Object.keys(province).sort(), ['cities', 'code', 'name'])
    assert.equal(province.name, provinceNames[province.code])
    assert.ok(Array.isArray(province.cities))
    for (const city of province.cities) {
      assert.deepEqual(Object.keys(city).sort(), ['code', 'name'])
      assert.equal(city.name, cityNames[city.code])
      assert.ok(city.code.startsWith(province.code.slice(0, 2)))
      exportedCities.push(city.code)
      cityCount += 1
    }
  }
  assert.equal(cityCount, 392)
  assert.equal(cityCount, Object.keys(cityNames).length)
  assert.deepEqual(exportedCities.sort(), Object.keys(cityNames).sort())
})

test('provinces 按省级代码前两位归属城市，并保留直辖市、省直辖县级市与港澳台条目', () => {
  const byCode = new Map(provinces.map((item) => [item.code, item]))
  assert.deepEqual(byCode.get('110000'), {
    code: '110000',
    name: '北京市',
    cities: [{ code: '110100', name: '北京市' }],
  })
  const zhejiang = byCode.get('330000')
  assert.ok(zhejiang)
  assert.equal(zhejiang.name, '浙江省')
  assert.equal(zhejiang.cities.length, 11)
  assert.deepEqual(zhejiang.cities[0], { code: '330100', name: '杭州市' })
  assert.deepEqual(zhejiang.cities.at(-1), { code: '331100', name: '丽水市' })
  assert.equal(
    zhejiang.cities.some((city) => city.code === '440100'),
    false
  )
  assert.ok(
    byCode.get('410000')?.cities.some((city) => city.code === '419001' && city.name === '济源市')
  )
  assert.ok(
    byCode.get('420000')?.cities.some((city) => city.code === '429004' && city.name === '仙桃市')
  )
  assert.ok(
    byCode.get('460000')?.cities.some((city) => city.code === '469001' && city.name === '五指山市')
  )
  assert.ok(
    byCode.get('650000')?.cities.some((city) => city.code === '659013' && city.name === '草湖市')
  )
  assert.ok(
    byCode.get('710000')?.cities.some((city) => city.code === '710100' && city.name === '台北市')
  )
  assert.deepEqual(byCode.get('810000')?.cities, [])
  assert.deepEqual(byCode.get('820000')?.cities, [])
})

test('normalizeLocation 对空值、原始值、函数与数组返回 null', () => {
  const decoratedArray = Object.assign(['CN'], { region: 'CN' })
  const values: unknown[] = [
    null,
    undefined,
    0,
    1,
    -1,
    NaN,
    0n,
    '',
    'CN',
    'US',
    true,
    false,
    Symbol('CN'),
    () => 'CN',
    [],
    ['CN'],
    decoratedArray,
    new String('CN'),
  ]
  for (const value of values) {
    assert.equal(
      normalizeLocation(value),
      null,
      typeof value === 'symbol' ? 'symbol' : String(value)
    )
  }
})

test('normalizeLocation 对非字符串、空白或不在 regionCodes 的 region 返回 null', () => {
  const cases: Record<string, unknown>[] = [
    {},
    { region: undefined },
    { region: null },
    { region: 110000 },
    { region: 1 },
    { region: true },
    { region: ['CN'] },
    { region: { code: 'CN' } },
    { region: new String('CN') },
    { region: '' },
    { region: ' ' },
    { region: 'XX' },
    { region: 'XK' },
    { region: 'EU' },
    { region: 'cn' },
    { region: 'CN ' },
    { region: ' CN' },
    { region: 'constructor' },
    { region: '__proto__' },
    { region: 'toString' },
    { region: 'hasOwnProperty' },
    { region: 'valueOf' },
  ]
  for (const value of cases) {
    assert.equal(normalizeLocation(value), null, JSON.stringify(value))
  }
})

test('normalizeLocation 对非 CN 地区只返回 { region }，忽略省、市及额外字段', () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ region: 'US', province: '110000', city: '110100' }, 'US'],
    [{ region: 'US', province: 'California', city: 'Los Angeles' }, 'US'],
    [{ region: 'JP', province: '999999', city: '999999' }, 'JP'],
    [{ region: 'HK', province: '810000', city: '810100' }, 'HK'],
    [{ region: 'TW', province: '710000', city: '710100' }, 'TW'],
    [{ region: 'MO', province: null, city: 123, extra: true }, 'MO'],
    [{ region: 'GB' }, 'GB'],
  ]
  for (const [value, region] of cases) {
    const result = normalizeLocation(value)
    assert.deepEqual(result, { region })
    assert.deepEqual(Object.keys(result ?? {}), ['region'])
  }
})

test('normalizeLocation 在 CN 且 province、city 均为 undefined 时返回 { region }', () => {
  assert.deepEqual(normalizeLocation({ region: 'CN' }), { region: 'CN' })
  assert.deepEqual(normalizeLocation({ region: 'CN', province: undefined, city: undefined }), {
    region: 'CN',
  })
  assert.deepEqual(normalizeLocation({ region: 'CN', city: undefined }), { region: 'CN' })
  assert.deepEqual(normalizeLocation({ region: 'CN', extra: 'ignored' }), { region: 'CN' })
  const input = { region: 'CN' }
  assert.notStrictEqual(normalizeLocation(input), input)
})

test('normalizeLocation 在 CN 下 province 缺失或为 undefined 而 city 已定义时返回 null', () => {
  const cases = [
    { region: 'CN', city: '110100' },
    { region: 'CN', city: '330100' },
    { region: 'CN', city: 'unknown' },
    { region: 'CN', city: null },
    { region: 'CN', province: undefined, city: '330100' },
  ]
  for (const value of cases) {
    assert.equal(normalizeLocation(value), null, JSON.stringify(value))
  }
})

test('normalizeLocation 对 CN 的非字符串、非法或原型键 province 返回 null', () => {
  const values: unknown[] = [
    '999999',
    '',
    ' ',
    '11000',
    '1100000',
    ' 110000',
    '110000 ',
    '33000',
    '330100',
    'CN',
    'constructor',
    '__proto__',
    'prototype',
    'toString',
    'hasOwnProperty',
    'valueOf',
    null,
    110000,
    true,
    ['110000'],
    { code: '110000' },
  ]
  for (const province of values) {
    assert.equal(normalizeLocation({ region: 'CN', province }), null, String(province))
  }
})

test('normalizeLocation 对全部有效 CN province 且 city 缺失时返回 { region, province }', () => {
  for (const { code } of provinces) {
    assert.deepEqual(
      normalizeLocation({ region: 'CN', province: code }),
      { region: 'CN', province: code },
      code
    )
  }
  assert.deepEqual(normalizeLocation({ region: 'CN', province: '330000', city: undefined }), {
    region: 'CN',
    province: '330000',
  })
  assert.deepEqual(normalizeLocation({ region: 'CN', province: '110000', city: undefined }), {
    region: 'CN',
    province: '110000',
  })
})

test('normalizeLocation 对全部有效 CN province 与 city 返回规范化完整对象', () => {
  let count = 0
  for (const province of provinces) {
    for (const city of province.cities) {
      const input = { region: 'CN', province: province.code, city: city.code }
      assert.deepEqual(normalizeLocation(input), input, `${province.code}/${city.code}`)
      count += 1
    }
  }
  assert.equal(count, 392)
  assert.deepEqual(
    normalizeLocation({
      region: 'CN',
      province: '330000',
      city: '330100',
      extra: 'ignored',
      provinceName: '浙江省',
    }),
    { region: 'CN', province: '330000', city: '330100' }
  )
})

test('normalizeLocation 对 CN 无效 city、他省 city 及非字符串 city 返回 null', () => {
  const invalidCities: unknown[] = [
    '999999',
    '',
    ' ',
    '33010',
    '330000',
    '330100 ',
    ' 330100',
    'constructor',
    '__proto__',
    'prototype',
    'toString',
    'hasOwnProperty',
    'valueOf',
    null,
    330100,
    true,
    ['330100'],
    { code: '330100' },
  ]
  for (const city of invalidCities) {
    assert.equal(normalizeLocation({ region: 'CN', province: '330000', city }), null, String(city))
  }
  const crossProvince = [
    { region: 'CN', province: '330000', city: '440100' },
    { region: 'CN', province: '330000', city: '110100' },
    { region: 'CN', province: '110000', city: '310100' },
    { region: 'CN', province: '460000', city: '110100' },
    { region: 'CN', province: '710000', city: '350100' },
  ]
  for (const value of crossProvince) {
    assert.equal(normalizeLocation(value), null, JSON.stringify(value))
  }
})

test('normalizeLocation 将 region、province、city 中的原型键按普通无效字符串拒绝', () => {
  const keys = ['constructor', '__proto__', 'prototype', 'toString', 'hasOwnProperty', 'valueOf']
  for (const key of keys) {
    assert.equal(normalizeLocation({ region: key }), null, `region:${key}`)
    assert.equal(normalizeLocation({ region: 'CN', province: key }), null, `province:${key}`)
    assert.equal(
      normalizeLocation({ region: 'CN', province: '330000', city: key }),
      null,
      `city:${key}`
    )
  }
  assert.equal(normalizeLocation(JSON.parse('{"region":"__proto__"}')), null)
})

test('getRegionName 对合法代码返回中英文名称，港澳台覆盖名优先', () => {
  assert.equal(getRegionName('CN', 'zh-CN'), '中国')
  assert.equal(getRegionName('CN', 'en-US'), 'China')
  assert.equal(getRegionName('US', 'zh-CN'), '美国')
  assert.equal(getRegionName('US', 'en-US'), 'United States')
  assert.equal(getRegionName('JP', 'zh-CN'), '日本')
  assert.equal(getRegionName('JP', 'en-US'), 'Japan')
  assert.equal(getRegionName('TW', 'zh-CN'), '中国台湾')
  assert.equal(getRegionName('TW', 'en-US'), 'Taiwan, China')
  assert.equal(getRegionName('HK', 'zh-CN'), '中国香港')
  assert.equal(getRegionName('HK', 'en-US'), 'Hong Kong, China')
  assert.equal(getRegionName('MO', 'zh-CN'), '中国澳门')
  assert.equal(getRegionName('MO', 'en-US'), 'Macao, China')
})

test('regionCodes 与数据源一致，且 getRegionName 对每个合法代码都返回非空名称', () => {
  assert.equal(regionCodes, dataRegionCodes)
  assert.equal(regionCodes.length, 249)
  for (const code of regionCodes) {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const name = getRegionName(code, locale)
      assert.equal(typeof name, 'string', `${locale}:${code}`)
      assert.notEqual(name, '', `${locale}:${code}`)
    }
  }
})

test('getRegionName 对非法、空、大小写不符、空白与原型名代码返回空串', () => {
  const invalid = [
    '',
    ' ',
    'XX',
    'ZZ',
    'USA',
    'XK',
    'EU',
    'cn',
    'Cn',
    'CN ',
    ' CN',
    'constructor',
    '__proto__',
    'prototype',
    'toString',
    'hasOwnProperty',
    'valueOf',
    '0',
    '[object Object]',
  ]
  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const code of invalid) {
      assert.equal(getRegionName(code, locale), '', `${locale}:${code}`)
    }
  }
})
