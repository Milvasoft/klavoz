import { type Readable } from 'svelte/store';
import { type Klavoz, type KlavozOptions, type KlavozTheme, type ServerConfig, type ShowMeInput } from 'klavoz';
export interface KlavozContext {
    klavoz: Klavoz;
    /** A tour is running now. */
    tourActive: Readable<boolean>;
    /** GET /v1/config, null until it arrives (or when the server cannot be reached). */
    config: Readable<ServerConfig | null>;
    theme?: KlavozTheme;
}
/** Options for a new instance, or an instance made elsewhere (then it is not destroyed here). */
export type KlavozSetup = (KlavozOptions & {
    instance?: undefined;
}) | (Partial<KlavozOptions> & {
    instance: Klavoz;
});
/**
 * Creates the context without a component: a Klavoz instance (or the `instance` given) with stores of its state.
 * destroy() stops the stores and destroys the instance it created.
 */
export declare function createKlavozContext(setup: KlavozSetup): KlavozContext & {
    destroy(): void;
};
/**
 * Call during a component's init (the root layout, say): creates the context for the component and its children,
 * and destroys the instance it created with the component.
 */
export declare function setKlavoz(setup: KlavozSetup): KlavozContext;
/** The context of the nearest setKlavoz or KlavozProvider: the instance, whether a tour runs, and the server config. */
export declare function getKlavoz(): KlavozContext;
/** The context key, to give a context to mount() in tests: mount(C, { context: new Map([[klavozContextKey, ctx]]) }). */
export declare const klavozContextKey: symbol;
/**
 * For apps whose own model calls tools: give `tool` (.openai, .anthropic or .mcp) to the model, and pass the tool
 * call's input to `handle` to start the tour. Call during a component's init.
 */
export declare function getShowMeTool(): {
    tool: {
        name: "show_me";
        description: string;
        openai: {
            type: "function";
            function: {
                name: string;
                description: string;
                parameters: {
                    readonly type: "object";
                    readonly properties: {
                        readonly goal: {
                            readonly type: "string";
                            readonly description: "What the user wants to do, in their own words and language.";
                        };
                    };
                    readonly required: readonly ["goal"];
                    readonly additionalProperties: false;
                };
            };
        };
        anthropic: {
            name: string;
            description: string;
            input_schema: {
                readonly type: "object";
                readonly properties: {
                    readonly goal: {
                        readonly type: "string";
                        readonly description: "What the user wants to do, in their own words and language.";
                    };
                };
                readonly required: readonly ["goal"];
                readonly additionalProperties: false;
            };
        };
        mcp: {
            name: string;
            description: string;
            inputSchema: {
                readonly type: "object";
                readonly properties: {
                    readonly goal: {
                        readonly type: "string";
                        readonly description: "What the user wants to do, in their own words and language.";
                    };
                };
                readonly required: readonly ["goal"];
                readonly additionalProperties: false;
            };
        };
        schema: {
            readonly type: "object";
            readonly properties: {
                readonly goal: {
                    readonly type: "string";
                    readonly description: "What the user wants to do, in their own words and language.";
                };
            };
            readonly required: readonly ["goal"];
            readonly additionalProperties: false;
        };
    };
    handle: (input: ShowMeInput | string) => Promise<void>;
};
