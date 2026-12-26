const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Title menu platform availability", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("title-bar");
  });
  it("keeps HTML menu operations unavailable on macOS", () => {
    const target = lumine.workspace.getElement(),
      supported = process.platform !== "darwin";
    assert.equal(lumine.commands.canDispatch(target, "title-bar:focus-menu"), supported);
    assert.equal(lumine.commands.canDispatch(target, "window:toggle-menu-bar"), supported);
    assert.equal(lumine.commands.canDispatch(target, "title-bar:toggle"), true);
  });
});
