import type { Snippet } from 'svelte';
import { type KlavozSetup } from './context.js';
type $$ComponentProps = KlavozSetup & {
    children?: Snippet;
};
declare const KlavozProvider: import("svelte").Component<$$ComponentProps, {}, "">;
type KlavozProvider = ReturnType<typeof KlavozProvider>;
export default KlavozProvider;
