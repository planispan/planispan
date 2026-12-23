/* global document -- used in browser callbacks. */
// A simplified file dialog in the style of macOS, for the clips that open a file.
export const pickerStyles = `
[data-guide-picker] { position: fixed; inset: 0; width: 100%; height: 100%; margin: 0; padding: 0;
  border: 0; display: grid; place-items: center; background: rgb(0 0 0 / 0.18);
  font: 13px/1.3 -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif; color: var(--text);
  --window: #f6f6f6; --side: #e9e9eb; --list: #ffffff; --stripe: #f4f5f5; --text: #1d1d1f;
  --soft: #7b7b80; --line: #d6d6d8; --blue: #0a7aff; --field: #ffffff; }
[data-guide-picker][data-theme="dark"] { --window: #2b2b2d; --side: #343437; --list: #1e1e20;
  --stripe: #28282a; --text: #f2f2f4; --soft: #9c9ca2; --line: #47474a; --field: #3b3b3e; }
[data-guide-picker] * { box-sizing: border-box; }
.gp-window { width: 720px; height: 420px; display: grid; grid-template: 1fr 52px / 168px 1fr;
  overflow: hidden; border-radius: 12px; background: var(--window);
  box-shadow: 0 0 0 0.5px var(--line), 0 24px 70px rgb(0 0 0 / 0.38); }
.gp-side { grid-row: 1 / 3; padding: 16px 10px; background: var(--side);
  border-right: 1px solid var(--line); }
.gp-side small { display: block; padding: 0 8px 6px; color: var(--soft); font-weight: 600;
  font-size: 11px; }
.gp-side div { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-radius: 6px; }
.gp-side div[data-on] { background: rgb(128 128 134 / 0.24); }
.gp-side svg { width: 15px; height: 15px; fill: none; stroke: var(--blue); stroke-width: 1.5;
  stroke-linejoin: round; }
.gp-main { display: grid; grid-template-rows: 48px 26px 1fr; min-height: 0; }
.gp-path { display: grid; place-items: center; }
.gp-path span { min-width: 190px; padding: 4px 12px; text-align: center; font-weight: 600;
  background: var(--field); border-radius: 6px; box-shadow: 0 0 0 0.5px var(--line); }
.gp-row { display: grid; grid-template-columns: 1fr 120px 76px; align-items: center;
  padding: 0 16px; height: 30px; }
.gp-head { height: 26px; color: var(--soft); font-size: 11px; font-weight: 500;
  border-block: 1px solid var(--line); background: var(--list); }
.gp-list { background: var(--list); }
.gp-list .gp-row:nth-child(even) { background: var(--stripe); }
.gp-row > span:first-child { display: flex; gap: 8px; align-items: center; }
.gp-row > span + span { color: var(--soft); }
.gp-row i { width: 15px; height: 19px; border-radius: 2px; background: #fff;
  box-shadow: 0 0 0 0.5px #9a9aa0; display: grid; place-items: end center; font: 700 5.5px sans-serif;
  color: #fff; }
.gp-row i::after { content: "PDF"; width: 100%; background: #e5413a; text-align: center; }
.gp-list .gp-row[data-on], .gp-list .gp-row[data-on] span { background: var(--blue); color: #fff; }
.gp-actions { display: flex; justify-content: flex-end; align-items: center; gap: 10px;
  padding: 0 16px; border-top: 1px solid var(--line); }
.gp-actions span { min-width: 76px; padding: 5px 14px; text-align: center; border-radius: 6px;
  background: var(--field); box-shadow: 0 0 0 0.5px var(--line), 0 1px 1px rgb(0 0 0 / 0.1); }
.gp-actions span + span { opacity: 0.5; background: var(--blue); color: #fff; }
.gp-window:has(.gp-row[data-on]) .gp-actions span { opacity: 1; }
`;

/** Runs in the browser. A popover, so it covers the dialogs of the app too. */
export function renderPicker({ files, theme, styles }) {
  const picker = document.createElement("div");
  picker.dataset.guidePicker = "";
  picker.dataset.theme = theme;
  picker.popover = "manual";
  const folder = '<path d="M2 4.5h4.5l1.5 2h6v7H2z"/>';
  const place = (name, on = "") =>
    `<div ${on}><svg viewBox="0 0 16 16">${folder}</svg>${name}</div>`;
  picker.innerHTML = `<style>${styles}</style><div class="gp-window">
    <div class="gp-side"><small>Favorites</small>${place("Desktop")}${place("Documents")}
      ${place("Downloads")}${place("Plans", "data-on")}</div>
    <div class="gp-main"><div class="gp-path"><span>Plans</span></div>
      <div class="gp-row gp-head"><span>Name</span><span>Date Modified</span><span>Size</span></div>
      <div class="gp-list">${files
        .map(
          ([name, date, size]) =>
            `<div class="gp-row"><span><i></i>${name}</span><span>${date}</span><span>${size}</span></div>`,
        )
        .join("")}</div></div>
    <div class="gp-actions"><span>Cancel</span><span>Open</span></div></div>`;
  picker.addEventListener("click", (event) => {
    const row = event.target.closest(".gp-list .gp-row");
    if (!row) return;
    for (const other of picker.querySelectorAll("[data-on].gp-row")) delete other.dataset.on;
    row.dataset.on = "";
  });
  document.body.append(picker);
  picker.showPopover();
}
