import type { Snippet } from 'svelte';
interface Props {
    /** The goal to show; or use getGoal to read it at click time (the chat's input, say). */
    goal?: string;
    getGoal?: () => string;
    /** Do it for me: the tour does the steps itself instead of showing them. */
    act?: boolean;
    /** Button content; default an icon and "Show me". */
    children?: Snippet;
    /** Replaces the default classes. */
    class?: string;
}
declare const ShowMeButton: import("svelte").Component<Props, {}, "">;
type ShowMeButton = ReturnType<typeof ShowMeButton>;
export default ShowMeButton;
