import { useLayoutEffect, type ReactNode } from 'react'
import { labelsEn } from 'klavoz'
import { useKlavoz } from './context.js'
import { TourIcon } from './KlavozChat.js'
import { injectStyles } from './styles.js'

export interface ShowMeButtonProps {
  /** The goal to show; or use getGoal to read it at click time (the chat's input, say). */
  goal?: string
  getGoal?: () => string
  /** Do it for me: Klavoz clicks the steps itself (the user still types and does every step that deletes, pays or sends). */
  act?: boolean
  /** Button content; default an icon and "Show me". */
  children?: ReactNode
  className?: string
}

/** A Show me button for an existing chat: starts a tour with the goal. */
export function ShowMeButton({ goal, getGoal, act, children, className }: ShowMeButtonProps) {
  const { klavoz } = useKlavoz()
  useLayoutEffect(() => { injectStyles() }, [])
  const label = klavoz.labels?.showMe ?? labelsEn.showMe
  const onClick = () => {
    const text = (getGoal ? getGoal() : goal ?? '').trim()
    if (text) void klavoz.startTour({ goal: text, ...(act ? { act: true } : {}) })
  }
  return (
    <button
      type="button"
      data-klavoz-ui="show-me"
      className={className ?? 'klz-root klz-show-me'}
      onClick={onClick}
      title={label}
      aria-label={typeof children === 'string' ? children : label}
    >
      {children ?? <><TourIcon /><span>{label}</span></>}
    </button>
  )
}
