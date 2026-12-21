/**
 * Light markdown for chat answers: paragraphs, line breaks, **bold**, *italic*, `inline code`, fenced code blocks,
 * bullet and numbered lists, headings (as bold lines) and [links](https://...). HTML in the text is always escaped;
 * links only allow http(s), mailto and relative URLs.
 */
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(text) {
    return text.replace(/[&<>"']/g, c => ESCAPES[c]);
}
function inline(raw) {
    let s = escapeHtml(raw);
    // Code spans first, kept aside so nothing inside them is formatted.
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, code) => { codes.push(`<code>${code}</code>`); return `\u0000${codes.length - 1}\u0000`; });
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
        const plain = url.replace(/&amp;/g, '&');
        if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(plain))
            return label;
        return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}
function blocks(text) {
    const out = [];
    let paragraph = [];
    let list = null;
    const flushParagraph = () => {
        if (paragraph.length)
            out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
        paragraph = [];
    };
    const flushList = () => {
        if (list)
            out.push(`<${list.type}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.type}>`);
        list = null;
    };
    for (const line of text.split('\n')) {
        const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
        const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
        const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
        if (bullet || numbered) {
            flushParagraph();
            const type = bullet ? 'ul' : 'ol';
            if (list && list.type !== type)
                flushList();
            if (!list)
                list = { type, items: [] };
            list.items.push((bullet ?? numbered)[1]);
        }
        else if (heading) {
            flushParagraph();
            flushList();
            out.push(`<p><strong>${inline(heading[1])}</strong></p>`);
        }
        else if (!line.trim()) {
            flushParagraph();
            flushList();
        }
        else {
            flushList();
            paragraph.push(line);
        }
    }
    flushParagraph();
    flushList();
    return out.join('');
}
/** Markdown → safe HTML. An unclosed code fence (while streaming) is shown as code. */
export function renderMarkdown(text) {
    const out = [];
    const fence = /```([\w+-]*)[^\n]*\n?([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let match;
    while ((match = fence.exec(text))) {
        if (match.index > last)
            out.push(blocks(text.slice(last, match.index)));
        const lang = match[1] ? ` data-lang="${escapeHtml(match[1])}"` : '';
        out.push(`<pre${lang}><code>${escapeHtml(match[2].replace(/\n$/, ''))}</code></pre>`);
        last = fence.lastIndex;
        if (match[0].length === 0)
            break;
    }
    if (last < text.length)
        out.push(blocks(text.slice(last)));
    return out.join('');
}
