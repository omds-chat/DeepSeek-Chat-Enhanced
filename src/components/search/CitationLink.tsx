import { createContext, useContext } from 'react'
import type { Source } from '../../services/chat/view.js'
import { HoverCard, type HoverCardTrigger } from './HoverCard.js'
import { citationTarget } from './citationTarget.js'
import { SourceCard } from './SourceCard.js'

/** Markdown 链接内部不能再嵌 <a>，引用据上下文退化为原生按钮打开外链。 */
export const CitationLinkContext = createContext(false)

/**
 * 正文里 [citation:N] 的数字角标：悬停预览来源，点击新标签打开。
 * 合法地址使用真实外链，链接内退化时使用原生按钮；样式由 .ds-markdown-cite 提供。
 * 来源地址协议不合法时仍提供键盘可达的按钮，点击切换来源预览而不伪造地址。
 */
export const CitationLink = ({ source }: { source: Source }) => {
  const nestedInLink = useContext(CitationLinkContext)
  const target = citationTarget(source.url)
  if (!target) {
    const renderPreviewTrigger: HoverCardTrigger<HTMLButtonElement> = ({ domRef, domProps }) => (
      <button ref={domRef} type="button" className="ds-markdown-cite" {...domProps}>
        {source.index}
      </button>
    )
    return (
      <HoverCard openOnClick renderTrigger={renderPreviewTrigger}>
        <SourceCard source={source} />
      </HoverCard>
    )
  }
  if (nestedInLink) {
    const renderButtonTrigger: HoverCardTrigger<HTMLButtonElement> = ({ domRef, domProps }) => (
      <button
        ref={domRef}
        type="button"
        className="ds-markdown-cite"
        {...domProps}
        onClick={(event) => {
          event.stopPropagation()
          window.open(target.href, target.target, 'noopener,noreferrer')
        }}
      >
        {source.index}
      </button>
    )
    return (
      <HoverCard renderTrigger={renderButtonTrigger}>
        <SourceCard source={source} />
      </HoverCard>
    )
  }
  const renderTrigger: HoverCardTrigger<HTMLAnchorElement> = ({ domRef, domProps }) => (
    <a
      ref={domRef}
      className="ds-markdown-cite"
      href={target.href}
      target={target.target}
      rel={target.rel}
      {...domProps}
      onClick={(event) => event.stopPropagation()}
    >
      {source.index}
    </a>
  )
  return (
    <HoverCard renderTrigger={renderTrigger}>
      <SourceCard source={source} />
    </HoverCard>
  )
}
