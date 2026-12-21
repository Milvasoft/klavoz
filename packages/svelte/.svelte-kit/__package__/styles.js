/** The chat's CSS, injected once as a <style> tag. Every class is klz- prefixed; colors are CSS variables. */
const CSS = `
.klz-root {
  --klz-accent: #3D45AA;
  --klz-radius: 14px;
  --klz-font: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --klz-bg: #ffffff;
  --klz-bg-soft: #f3f4f9;
  --klz-fg: #1b1d2a;
  --klz-muted: #6b6f85;
  --klz-border: rgba(15, 18, 34, 0.1);
  --klz-shadow: 0 18px 48px rgba(15, 18, 34, 0.22), 0 2px 8px rgba(15, 18, 34, 0.08);
  --klz-danger: #b3261e;
  --klz-danger-bg: #fdecea;
  font-family: var(--klz-font);
  font-size: 14px;
  line-height: 1.5;
  color: var(--klz-fg);
}
@media (prefers-color-scheme: dark) {
  .klz-root {
    --klz-bg: #17181f;
    --klz-bg-soft: #22242e;
    --klz-fg: #ecedf3;
    --klz-muted: #9a9db0;
    --klz-border: rgba(255, 255, 255, 0.1);
    --klz-shadow: 0 18px 48px rgba(0, 0, 0, 0.5);
    --klz-danger: #ffb4ab;
    --klz-danger-bg: rgba(179, 38, 30, 0.25);
  }
}
.klz-root *, .klz-root *::before, .klz-root *::after { box-sizing: border-box; }
.klz-floating { position: fixed; bottom: 20px; right: 20px; z-index: 2147482000; }
.klz-floating.klz-left { right: auto; left: 20px; }
.klz-launcher {
  display: grid; place-items: center; width: 56px; height: 56px; border: 0; border-radius: 50%;
  background: var(--klz-accent); color: #fff; cursor: pointer; box-shadow: var(--klz-shadow);
  transition: transform .15s ease, filter .15s ease;
}
.klz-launcher:hover { transform: translateY(-1px); filter: brightness(1.08); }
.klz-launcher.klz-busy::after {
  content: ""; position: absolute; top: 4px; right: 4px; width: 10px; height: 10px; border-radius: 50%;
  background: #2ecc71; border: 2px solid var(--klz-bg);
}
.klz-panel {
  display: flex; flex-direction: column; overflow: hidden; position: relative;
  background: var(--klz-bg); border: 1px solid var(--klz-border); border-radius: var(--klz-radius);
}
.klz-floating .klz-panel {
  width: 380px; height: 560px; max-height: calc(100vh - 40px); box-shadow: var(--klz-shadow);
  animation: klz-pop .18s ease;
}
.klz-inline .klz-panel { width: 100%; height: 100%; min-height: 360px; }
@keyframes klz-pop { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
.klz-header {
  display: flex; align-items: center; gap: 8px; padding: 12px 12px 12px 16px;
  border-bottom: 1px solid var(--klz-border);
}
.klz-header-title { flex: 1; font-weight: 600; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.klz-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--klz-accent); flex: none; }
.klz-icon-btn {
  display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--klz-muted); cursor: pointer; flex: none;
}
.klz-icon-btn:hover { background: var(--klz-bg-soft); color: var(--klz-fg); }
.klz-icon-btn[aria-pressed="true"] { color: var(--klz-accent); background: var(--klz-bg-soft); }
.klz-icon-btn:disabled { opacity: .4; cursor: default; }
.klz-root button:focus-visible, .klz-root select:focus-visible, .klz-root input:focus-visible, .klz-root textarea:focus-visible {
  outline: 2px solid var(--klz-accent); outline-offset: 2px;
}
.klz-thread { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.klz-msg { max-width: 86%; padding: 9px 13px; border-radius: 16px; overflow-wrap: anywhere; }
.klz-msg-user { align-self: flex-end; background: var(--klz-accent); color: #fff; border-bottom-right-radius: 5px; white-space: pre-wrap; }
.klz-msg-assistant { align-self: flex-start; background: var(--klz-bg-soft); border-bottom-left-radius: 5px; }
.klz-msg-error { background: var(--klz-danger-bg); color: var(--klz-danger); }
.klz-msg p { margin: 0 0 6px; } .klz-msg p:last-child { margin-bottom: 0; }
.klz-msg ul, .klz-msg ol { margin: 4px 0 6px; padding-left: 20px; }
.klz-msg li { margin: 2px 0; }
.klz-msg a { color: var(--klz-accent); text-decoration: underline; }
.klz-msg code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: rgba(127, 127, 140, .16); padding: 1px 5px; border-radius: 5px; }
.klz-msg pre { margin: 6px 0; padding: 10px 12px; border-radius: 10px; background: #0f1222; color: #e6e8f2; overflow-x: auto; }
.klz-msg pre code { background: none; padding: 0; color: inherit; }
.klz-typing { display: inline-flex; gap: 4px; padding: 4px 0; }
.klz-typing span { width: 6px; height: 6px; border-radius: 50%; background: var(--klz-muted); animation: klz-blink 1.2s infinite ease-in-out; }
.klz-typing span:nth-child(2) { animation-delay: .15s; } .klz-typing span:nth-child(3) { animation-delay: .3s; }
@keyframes klz-blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
.klz-chip {
  align-self: center; display: inline-flex; align-items: center; gap: 6px; max-width: 92%;
  padding: 5px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 500;
  color: var(--klz-accent); background: color-mix(in srgb, var(--klz-accent) 12%, var(--klz-bg));
  border: 1px solid color-mix(in srgb, var(--klz-accent) 25%, transparent);
}
.klz-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.klz-intro { margin: auto 12px; text-align: center; opacity: .7; }
.klz-suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.klz-suggestion {
  padding: 6px 12px; border: 1px solid var(--klz-border); border-radius: 999px; background: var(--klz-bg);
  color: var(--klz-fg); font: inherit; font-size: 13px; cursor: pointer; text-align: left;
}
.klz-suggestion:hover { border-color: var(--klz-accent); color: var(--klz-accent); }
.klz-composer { display: flex; align-items: flex-end; gap: 6px; padding: 10px; border-top: 1px solid var(--klz-border); }
.klz-input {
  flex: 1; resize: none; min-height: 38px; max-height: 140px; padding: 8px 12px; border: 1px solid var(--klz-border);
  border-radius: 12px; background: var(--klz-bg); color: var(--klz-fg); font: inherit; outline: none;
}
.klz-input:focus { border-color: var(--klz-accent); }
.klz-send {
  display: grid; place-items: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 12px;
  background: var(--klz-accent); color: #fff; cursor: pointer; flex: none;
}
.klz-send:disabled { opacity: .45; cursor: default; }
.klz-settings {
  position: absolute; inset: 57px 0 auto 0; z-index: 2; display: grid; gap: 12px; padding: 14px 16px;
  background: var(--klz-bg); border-bottom: 1px solid var(--klz-border); box-shadow: 0 10px 20px rgba(15, 18, 34, .08);
}
.klz-field { display: grid; gap: 4px; font-size: 12.5px; color: var(--klz-muted); }
.klz-field-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.klz-field select, .klz-field input[type=number] {
  height: 34px; padding: 0 8px; border: 1px solid var(--klz-border); border-radius: 8px;
  background: var(--klz-bg); color: var(--klz-fg); font: inherit; font-size: 13px;
}
.klz-field input[type=range] { accent-color: var(--klz-accent); width: 100%; }
.klz-link { justify-self: start; padding: 0; border: 0; background: none; color: var(--klz-accent); font: inherit; font-size: 12.5px; cursor: pointer; }
.klz-show-me {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 1px solid var(--klz-accent);
  border-radius: 8px; background: transparent; color: var(--klz-accent); font: 500 13px var(--klz-font); cursor: pointer;
}
.klz-show-me:hover { background: var(--klz-accent); color: #fff; }
.klz-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (max-width: 480px) {
  .klz-floating .klz-panel { position: fixed; inset: 0; width: auto; height: auto; max-height: none; border-radius: 0; border: 0; }
}
@media (prefers-reduced-motion: reduce) { .klz-floating .klz-panel, .klz-launcher, .klz-typing span { animation: none; transition: none; } }
`;
const ID = 'klz-styles';
export function injectStyles() {
    if (typeof document === 'undefined' || document.getElementById(ID))
        return;
    const style = document.createElement('style');
    style.id = ID;
    style.textContent = CSS;
    document.head.appendChild(style);
}
