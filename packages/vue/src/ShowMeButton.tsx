import { defineComponent, onBeforeMount, type PropType } from 'vue'
import { labelsEn } from 'klavoz'
import { useKlavoz } from './context.js'
import { injectStyles } from './styles.js'
import { tourIcon } from './icons.js'

/**
 * A Show me button for an existing chat: starts a tour with the goal. The default slot replaces the icon and "Show me";
 * a class attribute replaces the default classes.
 */
export const ShowMeButton = defineComponent({
  name: 'ShowMeButton',
  inheritAttrs: false,
  props: {
    /** The goal to show; or use getGoal to read it at click time (the chat's input, say). */
    goal: String,
    getGoal: Function as PropType<() => string>,
    /** Do it for me: the tour does the steps itself instead of showing them. */
    act: { type: Boolean, default: false }
  },
  setup(props, { slots, attrs }) {
    const { klavoz } = useKlavoz()
    onBeforeMount(injectStyles)
    const label = klavoz.labels?.showMe ?? labelsEn.showMe
    const onClick = () => {
      const text = (props.getGoal ? props.getGoal() : props.goal ?? '').trim()
      if (!text) return
      // act is newer than some cores; a variable keeps it out of the excess property check.
      const input: { goal: string; act?: boolean } = props.act ? { goal: text, act: true } : { goal: text }
      void klavoz.startTour(input)
    }
    return () => (
      <button
        type="button"
        data-klavoz-ui="show-me"
        title={label}
        aria-label={label}
        {...attrs}
        class={attrs.class ?? 'klz-root klz-show-me'}
        onClick={onClick}
      >
        {slots.default?.() ?? [tourIcon(), <span>{label}</span>]}
      </button>
    )
  }
})
