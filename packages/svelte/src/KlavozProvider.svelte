<script lang="ts">
  import type { Snippet } from 'svelte'
  import { setKlavoz, type KlavozSetup } from './context.js'

  // Creates one Klavoz instance for its children (or uses the `instance` given) and destroys the one it created.
  let { children, ...setup }: KlavozSetup & { children?: Snippet } = $props()
  // svelte-ignore state_referenced_locally
  setKlavoz(setup as KlavozSetup)
</script>

{@render children?.()}
