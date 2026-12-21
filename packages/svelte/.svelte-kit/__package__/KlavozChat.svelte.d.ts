import { type Labels } from 'klavoz';
import { type ChatItem } from './chat.js';
interface Props {
    /** floating: a launcher button that opens a panel; inline: the panel fills its container. Default floating. */
    variant?: 'floating' | 'inline';
    title?: string;
    placeholder?: string;
    /** First assistant message, shown and not sent. */
    welcome?: string;
    /** Clickable starter prompts, shown while the thread is empty. */
    suggestions?: string[];
    /** Lets the chat model start tours through show_me. Default true. */
    allowTours?: boolean;
    /** The gear button with model, temperature, max tokens and tour mode. Default true. */
    showSettings?: boolean;
    labels?: Partial<Labels>;
    class?: string;
    /** Called when a user message is sent and when an answer is complete. */
    onmessage?: (message: ChatItem) => void;
    /** sessionStorage key of the history (localStorage key prefix of the settings). Default klavoz.chat. */
    storageKey?: string;
    /** Floating variant: the corner. Default bottom-right. */
    position?: 'bottom-right' | 'bottom-left';
    /** Floating variant: start open. */
    defaultOpen?: boolean;
}
declare const KlavozChat: import("svelte").Component<Props, {}, "">;
type KlavozChat = ReturnType<typeof KlavozChat>;
export default KlavozChat;
