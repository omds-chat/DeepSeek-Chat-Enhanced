import { isWebUrl } from '../../utils/url.js'

export type CitationTarget = {
  href: string
  target: '_blank'
  rel: 'noopener noreferrer'
}

/** 只为可用的 HTTP(S) 地址生成外链属性，缺地址或协议不合法时不伪造 href。 */
export const citationTarget = (url: string): CitationTarget | null =>
  isWebUrl(url)
    ? {
        href: url,
        target: '_blank',
        rel: 'noopener noreferrer',
      }
    : null
