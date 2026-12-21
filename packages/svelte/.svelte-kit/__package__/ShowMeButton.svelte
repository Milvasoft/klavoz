<script lang="ts">
  import type { Snippet } from 'svelte'
  import { labelsEn } from 'klavoz'
  import { getKlavoz } from './context.js'
  import { injectStyles } from './styles.js'
  import TourIcon from './TourIcon.svelte'

  interface Props {
    /** The goal to show; or use getGoal to read it at click time (the chat's input, say). */
    goal?: string
    getGoal?: () => string
    /** Do it for me: the tour does the steps itself instead of showing them. */
    act?: boolean
    /** Button content; default an icon and "Show me". */
    children?: Snippet
    /** Replaces the default classes. */
    class?: string
  }

  // A Show me button for an existing chat: starts a tour with the goal.
  let { goal, getGoal, act = false, children, class: className }: Props = $props()
  const { klavoz } = getKlavoz()
  injectStyles()
  const label = klavoz.labels?.showMe ?? labelsEn.showMe

  function onclick() {
    const text = (getGoal ? getGoal() : goal ?? '').trim()
    if (!text) return
    // act is newer than some cores; a variable keeps it out of the excess property check.
    const input: { goal: string; act?: boolean } = act ? { goal: text, act: true } : { goal: text }
    void klavoz.startTour(input)
  }
</script>

<button type="button" data-klavoz-ui="show-me" class={className ?? 'klz-root klz-show-me'} {onclick} title={label} aria-label={label}>
  {#if children}{@render children()}{:else}<TourIcon /><span>{label}</span>{/if}
</button>
