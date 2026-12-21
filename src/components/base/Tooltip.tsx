import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../../app/viewport.js'
import { useAnchoredPosition, useDelayedOpen } from './anchored.js'
import styles from './Tooltip.module.css'

export type TooltipPlacement = 'top' | 'bottom'

const ENTER_DELAY = 100

/**
 * 悬停 100ms 后出现，离开立即消失；键盘 focus-visible 聚焦立即显示同一文案，失焦或 Escape 立即收起；移动端不显示。
 * 触发元素外包一层 display: contents，不影响布局。
 */
export const Tooltip = ({
  content,
  placement = 'top',
  children,
}: {
  content: ReactNode
  placement?: TooltipPlacement
  children: ReactNode
}) => {
  const isMobile = useIsMobile()
  const { open, setOpen, schedule, cancel } = useDelayedOpen()
  // 键盘 focus-visible 聚焦期间保持提示: 聚焦滚入视口或指针掠过都不收起, 只由失焦或 Escape 结束
  const focusVisibleRef = useRef(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { side: placement, align: 'center', measureFirstChild: true, measureKey: content }
  )

  useEffect(() => () => cancel(), [cancel])

  // 滚动时收起提示。
  useEffect(() => {
    if (!open) {
      return
    }
    const onScroll = () => {
      if (!focusVisibleRef.current) {
        setOpen(false)
      }
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open, setOpen])

  // 键盘聚焦时 Escape 收起提示, 不拦截事件以免影响页面内的其它 Escape 行为
  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        focusVisibleRef.current = false
        schedule(false, 0)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, schedule])

  const visible = open && !isMobile && Boolean(content)

  return (
    <>
      <span
        ref={anchorRef}
        className={styles.trigger}
        onMouseEnter={() => schedule(true, ENTER_DELAY)}
        onMouseLeave={() => {
          if (!focusVisibleRef.current) {
            schedule(false, 0)
          }
        }}
        onFocus={(event) => {
          const target = event.target
          // 仅键盘可见焦点触发, 指针点击后的聚焦不重复弹出提示
          if (target instanceof Element && target.matches(':focus-visible')) {
            focusVisibleRef.current = true
            schedule(true, 0)
          }
        }}
        onBlur={() => {
          focusVisibleRef.current = false
          schedule(false, 0)
        }}
      >
        {children}
      </span>
      {visible
        ? createPortal(
            <div
              ref={floatingRef}
              role="tooltip"
              className={styles.tooltip}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
            >
              {content}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
