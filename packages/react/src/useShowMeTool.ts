import { useCallback } from 'react'
import { showMeTool, type ShowMeInput } from 'klavoz'
import { useKlavoz } from './context.js'

/**
 * For apps whose own model calls tools: give `tool` (.openai, .anthropic or .mcp) to the model, and pass the tool
 * call's input to `handle` to start the tour.
 */
export function useShowMeTool() {
  const { klavoz } = useKlavoz()
  const handle = useCallback((input: ShowMeInput | string) => {
    const goal = (typeof input === 'string' ? input : input?.goal ?? '').trim()
    if (!goal) return Promise.resolve()
    return klavoz.startTour({ goal })
  }, [klavoz])
  return { tool: showMeTool, handle }
}
