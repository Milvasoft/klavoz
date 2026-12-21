import { getContext, hasContext, onDestroy, setContext } from 'svelte';
import { readable } from 'svelte/store';
import { createKlavoz, showMeTool } from 'klavoz';
const KEY = Symbol('klavoz');
/**
 * Creates the context without a component: a Klavoz instance (or the `instance` given) with stores of its state.
 * destroy() stops the stores and destroys the instance it created.
 */
export function createKlavozContext(setup) {
    const { instance, ...options } = setup;
    const klavoz = instance ?? createKlavoz(options);
    const tourActive = readable(klavoz.tourActive, set => {
        set(klavoz.tourActive);
        const offs = [klavoz.on('tour:start', () => set(true)), klavoz.on('tour:end', () => set(false))];
        return () => offs.forEach(off => off());
    });
    const config = readable(null, set => {
        let live = true;
        klavoz.getConfig().then(c => { if (live)
            set(c); }, () => { });
        return () => { live = false; };
    });
    return { klavoz, tourActive, config, theme: options.theme, destroy() { if (!instance)
            klavoz.destroy(); } };
}
/**
 * Call during a component's init (the root layout, say): creates the context for the component and its children,
 * and destroys the instance it created with the component.
 */
export function setKlavoz(setup) {
    const context = createKlavozContext(setup);
    setContext(KEY, context);
    onDestroy(() => context.destroy());
    return context;
}
/** The context of the nearest setKlavoz or KlavozProvider: the instance, whether a tour runs, and the server config. */
export function getKlavoz() {
    if (!hasContext(KEY))
        throw new Error('getKlavoz needs setKlavoz or <KlavozProvider> above it');
    return getContext(KEY);
}
/** The context key, to give a context to mount() in tests: mount(C, { context: new Map([[klavozContextKey, ctx]]) }). */
export const klavozContextKey = KEY;
/**
 * For apps whose own model calls tools: give `tool` (.openai, .anthropic or .mcp) to the model, and pass the tool
 * call's input to `handle` to start the tour. Call during a component's init.
 */
export function getShowMeTool() {
    const { klavoz } = getKlavoz();
    const handle = (input) => {
        const goal = (typeof input === 'string' ? input : input?.goal ?? '').trim();
        if (!goal)
            return Promise.resolve();
        return klavoz.startTour({ goal });
    };
    return { tool: showMeTool, handle };
}
