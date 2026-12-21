import {
  useCallback,
  useEffect,
  useId,
  type FocusEvent,
  type HTMLAttributes,
  type MouseEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDelayedOpen, useDismiss } from '../base/anchored.js'
import styles from './HoverCard.module.css'

const ENTER_DELAY = 300
const LEAVE_DELAY = 100
const GAP = 6

export type HoverCardTrigger<T extends HTMLElement = HTMLElement> = (props: {
  domRef: MutableRefObject<T | null>
  domProps: Omit<HTMLAttributes<T>, 'children' | 'className' | 'style'> | undefined
}) => ReactNode

/**
 * 悬停 300ms 后在触发元素下方显示卡片（放不下则上方），鼠标可移入卡片。
 * 无可用链接的引用可用 openOnClick 改为按钮切换，并支持 Esc、外部点击与失焦关闭。
 */
export function HoverCard<T extends HTMLElement = HTMLElement>({
  renderTrigger,
  children,
  openOnClick = false,
}: {
  renderTrigger: HoverCardTrigger<T>
  children: ReactNode
  openOnClick?: boolean
}) {
  const { open, setOpen, schedule, cancel } = useDelayedOpen()
  const { anchorRef, floatingRef, position } = useAnchoredPosition<T, HTMLDivElement>(
    open,
    { align: 'center', offset: GAP }
  )
  const popupId = useId()
  const dismiss = useCallback(() => {
    cancel()
    setOpen(false)
  }, [cancel, setOpen])
  useDismiss(open, [anchorRef, floatingRef], dismiss)

  useEffect(() => () => cancel(), [cancel])

  const domProps: Omit<HTMLAttributes<T>, 'children' | 'className' | 'style'> = {
    onMouseEnter: () => schedule(true, ENTER_DELAY),
    onMouseLeave: () => schedule(false, LEAVE_DELAY),
  }
  if (openOnClick) {
    domProps.onClick = (event: MouseEvent<T>) => {
      event.stopPropagation()
      cancel()
      setOpen((value) => !value)
    }
    domProps.onBlur = (event: FocusEvent<T>) => {
      if (!floatingRef.current?.contains(event.relatedTarget as Node | null)) {
        dismiss()
      }
    }
    domProps['aria-expanded'] = open
    domProps['aria-controls'] = open ? popupId : undefined
  }

  return (
    <>
      {renderTrigger({ domRef: anchorRef, domProps })}
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              id={openOnClick ? popupId : undefined}
              className={styles.card}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
              onMouseEnter={cancel}
              onMouseLeave={() => schedule(false, LEAVE_DELAY)}
            >
              {children}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
