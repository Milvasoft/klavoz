export const uid = () => Math.random().toString(36).slice(2, 10);
export function load(storage, key, fallback) {
    try {
        const raw = storage().getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    }
    catch {
        return fallback;
    }
}
export function store(storage, key, value) {
    try {
        storage().setItem(key, JSON.stringify(value));
    }
    catch { /* private mode or full */ }
}
export const session = () => sessionStorage;
export const local = () => localStorage;
/** Drops unset settings so the server uses its defaults. */
export function clean(settings) {
    const out = {};
    if (settings.model)
        out.model = settings.model;
    if (typeof settings.temperature === 'number')
        out.temperature = settings.temperature;
    if (typeof settings.maxTokens === 'number' && settings.maxTokens > 0)
        out.maxTokens = settings.maxTokens;
    return Object.keys(out).length ? out : undefined;
}
export function price(model) {
    return model.price ? ` · $${model.price.input}/$${model.price.output} per 1M` : '';
}
/** The theme as the CSS variables of the chat. */
export function themeVars(theme) {
    const v = {};
    if (theme?.accent)
        v['--klz-accent'] = theme.accent;
    if (theme?.radius != null)
        v['--klz-radius'] = `${theme.radius}px`;
    if (theme?.font)
        v['--klz-font'] = theme.font;
    return v;
}
