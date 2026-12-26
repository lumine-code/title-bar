const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { ipcRenderer } = require("electron");

async function pointer(type, element) {
  const rect = element.getBoundingClientRect();
  await ipcRenderer.invoke("lumine:window", "sendInputEvent", {
    type,
    x: Math.floor(rect.left + rect.width / 2),
    y: Math.floor(rect.top + rect.height / 2),
    button: "left",
    clickCount: 1,
  });
}

async function hover(element) {
  const deadline = Date.now() + 3000;
  do {
    // Theme and menu layout can still move a control after the first input
    // event. Re-read its position and wait for native hover to settle.
    await pointer("mouseMove", element);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (element.matches(":hover")) return;
  } while (Date.now() < deadline);
  throw new Error(`Native hover did not reach ${element.getAttribute("aria-label")}`);
}

describe("Title bar window controls above modal backdrops", () => {
  for (const controlTheme of ["Default", "Windows 11", "macOS Tahoe", "GNOME"]) {
    it(`keeps ${controlTheme} controls clickable and highlighted without dismissing the modal`, async (t) => {
      const workspace = lumine.workspace.getElement();
      globalThis.attachToDOM(workspace);
      const previousStyle = workspace.getAttribute("style");
      // Exercise the real workspace above the test reporter, preserving the
      // relative layers of the title bar and its modal panel.
      workspace.style.cssText =
        "position:fixed;inset:0;z-index:100000;--title-bar-transition-normal:0s;--title-bar-transition-slow:0s";
      await lumine.packages.activatePackage("one-theme");
      await lumine.packages.activatePackage("one-day-ui");
      await lumine.packages.activatePackage("title-bar");
      const view = window.titleBar.titleBarView;
      const chrome = view.chrome;
      const previousTheme = lumine.config.get("title-bar.controlTheme");
      lumine.config.set("title-bar.controlTheme", controlTheme);
      const minimize = t.mock.method(chrome.controller, "minimize", () => {});
      const maximize = t.mock.method(chrome, "toggleMaximized", () => {});
      const close = t.mock.method(chrome.controller, "requestClose", () => {});
      const host = lumine.workspace.addSelectList({
        items: [{ id: "choice", name: "Choice" }],
        getItemId: (item) => item.id,
        search: { getFilterText: (item) => item.name },
        renderItem: (item) => ({ primary: item.name }),
      });

      try {
        await host.show();
        const panel = host.getPanel().getElement();
        const lostFocus = t.mock.fn();
        panel.addEventListener("focusout", lostFocus);
        assert.ok(getComputedStyle(panel, "::after").backdropFilter.includes("blur("));
        for (const button of Object.values(chrome.windowControls)) {
          const rect = button.getBoundingClientRect();
          for (const y of [Math.ceil(rect.top), Math.floor(rect.top + rect.height / 2)]) {
            const target = document.elementFromPoint(Math.floor(rect.left + rect.width / 2), y);
            assert.equal(target?.closest("[data-window-control]"), button);
          }
          await hover(button);
          assert.equal(button.matches(":hover"), true);
          const style = getComputedStyle(button);
          if (chrome.element.classList.contains("theme-windows-11")) {
            assert.equal(style.borderRadius, "0px");
          } else if (chrome.element.classList.contains("theme-gnome")) {
            assert.equal(style.borderRadius, "50%");
          }
          const color = chrome.element.classList.contains("theme-macos-tahoe")
            ? getComputedStyle(button, "::before").backgroundColor
            : style.backgroundColor;
          assert.notEqual(color, "rgba(0, 0, 0, 0)");
          await pointer("mouseDown", button);
          await pointer("mouseUp", button);
          await new Promise((resolve) => requestAnimationFrame(resolve));
          assert.equal(host.isVisible(), true);
          assert.equal(panel.contains(document.activeElement), true);
        }
        assert.equal(minimize.mock.callCount(), 1);
        assert.equal(maximize.mock.callCount(), 1);
        assert.equal(close.mock.callCount(), 1);
        assert.equal(lostFocus.mock.callCount(), 0);

        // Ordinary title-bar actions remain behind the modal backdrop.
        const icon = chrome.appIcon.getBoundingClientRect();
        const target = document.elementFromPoint(
          Math.floor(icon.left + icon.width / 2),
          Math.floor(icon.top + icon.height / 2),
        );
        assert.equal(target, panel);
      } finally {
        await host.destroy();
        lumine.config.set("title-bar.controlTheme", previousTheme);
        await lumine.packages.deactivatePackage("one-day-ui");
        await lumine.packages.deactivatePackage("one-theme");
        if (previousStyle === null) workspace.removeAttribute("style");
        else workspace.setAttribute("style", previousStyle);
      }
    });
  }
});
