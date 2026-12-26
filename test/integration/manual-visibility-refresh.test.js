const { beforeEach, describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
beforeEach((t) => {
  for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
    if (!(typeof lumine.shell[method]?.mock?.callCount === "function"))
      t.mock.method(lumine.shell, method, async () => {});
  if (!(typeof lumine.application.openWindow?.mock?.callCount === "function"))
    t.mock.method(lumine.application, "openWindow", async () => {});
});

describe("Title Bar manual visibility during window refresh", () => {
  let view;
  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded("title-bar"))
      await lumine.packages.unloadPackage("title-bar");
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("title-bar");
    // This generation exposes its own chrome in dev mode. The refresh asks
    // the actual primary Core WindowService for state; no getter is replaced.
    view = window.titleBar.titleBarView;
    await view.chrome.syncWindowState();
    assert.equal(view.chrome.windowState.fullscreen, false);
  });
  afterEach(async () => {
    if (lumine.packages.isPackageLoaded("title-bar"))
      await lumine.packages.unloadPackage("title-bar");
    view = null;
  });
  it("keeps the publicly hidden title bar hidden after reading the current window state", async () => {
    await lumine.commands.dispatch(lumine.workspace.getElement(), "title-bar:toggle");
    assert.equal(view.element.classList.contains("no-title-bar"), true);
    assert.equal(getComputedStyle(view.element).display, "none");
    await view.chrome.syncWindowState();
    assert.equal(view.element.classList.contains("no-title-bar"), true);
    assert.equal(getComputedStyle(view.element).display, "none");
  });
  it("keeps the ordinary shown bar after toggling it back and refreshing current state", async () => {
    const workspace = lumine.workspace.getElement();
    await lumine.commands.dispatch(workspace, "title-bar:toggle");
    await lumine.commands.dispatch(workspace, "title-bar:toggle");
    await view.chrome.syncWindowState();
    assert.equal(view.element.classList.contains("no-title-bar"), false);
    assert.notEqual(getComputedStyle(view.element).display, "none");
  });
});
