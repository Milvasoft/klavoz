/**
 * Light markdown for chat answers: paragraphs, line breaks, **bold**, *italic*, `inline code`, fenced code blocks,
 * bullet and numbered lists, headings (as bold lines) and [links](https://...). HTML in the text is always escaped;
 * links only allow http(s), mailto and relative URLs.
 */
export declare function escapeHtml(text: string): string;
/** Markdown → safe HTML. An unclosed code fence (while streaming) is shown as code. */
export declare function renderMarkdown(text: string): string;
