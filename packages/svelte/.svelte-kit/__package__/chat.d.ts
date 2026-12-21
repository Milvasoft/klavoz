import type { ChatSettings, KlavozTheme, ModelOption } from 'klavoz';
/** One entry of the thread. A tour chip is shown, never sent to the model. */
export interface ChatItem {
    id: string;
    role: 'user' | 'assistant' | 'tour';
    content: string;
    error?: boolean;
}
export declare const uid: () => string;
export declare function load<T>(storage: () => Storage, key: string, fallback: T): T;
export declare function store(storage: () => Storage, key: string, value: unknown): void;
export declare const session: () => Storage;
export declare const local: () => Storage;
/** Drops unset settings so the server uses its defaults. */
export declare function clean(settings: ChatSettings): ChatSettings | undefined;
export declare function price(model: ModelOption): string;
/** The theme as the CSS variables of the chat. */
export declare function themeVars(theme?: KlavozTheme): Record<string, string>;
