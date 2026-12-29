const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");

function isCloseTo(actual, expected, precision = 2) {
  if (actual === null || expected === null) throw new TypeError("Expected numbers");
  if (Math.abs(expected) === Infinity) return actual === expected;
  const scale = 10 ** (precision + 1);
  return Math.round(Math.abs(expected - actual) * scale) <= (10 ** -precision / 2) * scale;
}
const { ipcRenderer } = require("electron");

async function nativePointer(type, element) {
  const rect = element.getBoundingClientRect();
  await ipcRenderer.invoke("lumine:window", "sendInputEvent", {
    type,
    x: Math.floor(rect.left + rect.width / 2),
    y: Math.floor(rect.top + rect.height / 2),
    button: "left",
    clickCount: 1,
  });
}

async function nativeHover(element) {
  const deadline = Date.now() + 3000;
  do {
    await nativePointer("mouseMove", element);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (element.matches(":hover")) return;
  } while (Date.now() < deadline);
  throw new Error(`Native hover did not reach ${element.id || element.className}`);
}

async function nativeKey(keyCode) {
  for (const type of ["keyDown", "keyUp"]) {
    await ipcRenderer.invoke("lumine:window", "sendInputEvent", { type, keyCode });
  }
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

describe("Title bar control overflow", () => {
  let view;
  let popup;

  beforeEach(async () => {
    await lumine.packages.activatePackage("title-bar");
  });

  afterEach(() => {
    popup?.close({ restoreFocus: false });
    popup = null;
    view?.deactivate();
    view = null;
  });

  function createView({ theme = "Windows 11", platform = "win32", width = 680 } = {}) {
    // A previous lifecycle spec may have unloaded the package's modules.
    const { TitleBarView } = require("../../lib/view");
    const { Config } = require("../../lib/types");
    const config = new Config();
    config.windowControlTheme = theme;
    view = new TitleBarView(config, { platform });
    Object.assign(view.element.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: `${width}px`,
      zIndex: "100000",
    });
    view.element.style.setProperty("--title-bar-transition-normal", "0s");
    view.element.style.setProperty("--title-bar-transition-slow", "0s");
    view.chrome.setTitle("Signal Lab project");
    globalThis.attachToDOM(view.element);
    return view;
  }

  function addTiles(count = 10, tag = "button") {
    return Array.from({ length: count }, (_, index) => {
      const element = document.createElement(tag);
      if (tag === "button") element.type = "button";
      element.setAttribute("aria-label", `Control ${index + 1}`);
      element.textContent = String(index + 1);
      element.style.width = "40px";
      element.style.flexShrink = "0";
      return view.getControlTiles().addItem({ item: element, priority: index });
    });
  }

  async function settled(predicate, description) {
    await waitForFrames(predicate, { frames: 120, description });
  }

  async function withQuickLayout(options, exercise) {
    const packages = ["one-theme", "one-day-ui", "quick-layout"];
    const activeBefore = new Set(packages.filter((name) => lumine.packages.isPackageActive(name)));
    const settings = ["showDockButtons", "showLayoutButtons", "showFullScreenButton"];
    const values = new Map(
      settings.map((name) => [name, lumine.config.get(`quick-layout.${name}`)]),
    );
    let contribution;
    const parking = document.createElement("div");
    parking.style.cssText = "position:fixed;left:0;top:100px;width:20px;height:20px;z-index:100001";
    globalThis.attachToDOM(parking);

    try {
      for (const name of packages) await lumine.packages.activatePackage(name);
      for (const name of settings) lumine.config.set(`quick-layout.${name}`, true);
      createView(options);
      if (options.title) view.chrome.setTitle(options.title);
      const editorWindow = lumine.workspace.getMainWindow();
      const quickLayout = lumine.packages.getActivePackage("quick-layout").mainModule;
      contribution = quickLayout.consumeWindowTitleBar(view.getControlTiles(), {
        window: editorWindow,
        document,
        workspace: lumine.workspace,
        editorContainer: editorWindow.getEditorContainer(),
      });
      view.layout();
      const tile = view.controlTilesElement.querySelector("#quick-layout-toggle-left-dock");
      assert.ok(tile instanceof HTMLElement);
      await exercise({ tile, parking, editorWindow });
    } finally {
      contribution?.dispose();
      for (const [name, value] of values) {
        if (value === undefined) lumine.config.unset(`quick-layout.${name}`);
        else lumine.config.set(`quick-layout.${name}`, value);
      }
      for (const name of packages.toReversed()) {
        if (!activeBefore.has(name)) await lumine.packages.deactivatePackage(name);
      }
      parking.remove();
    }
  }

  for (const [theme, platform] of [
    ["Windows 11", "win32"],
    ["GNOME", "win32"],
    ["macOS Tahoe", "win32"],
    ["macOS Tahoe", "darwin"],
  ]) {
    it(`reveals the original controls over the title with ${theme} on ${platform}`, async (t) => {
      createView({ theme, platform });
      const tiles = addTiles();
      const row = view.controlTilesElement;
      const overflow = view.controlOverflow;
      view.layout();
      assert.equal(overflow.collapsed, true);
      assert.equal(overflow.button.getAttribute("aria-expanded"), "false");
      const trigger = overflow.button.getBoundingClientRect();
      const click = t.mock.fn();
      tiles[0].getItem().addEventListener("click", click);

      overflow.button.click();
      await settled(
        () => overflow.expanded && Number(getComputedStyle(view.titleElement).opacity) === 0,
        "the expanded controls hide the title",
      );
      assert.equal(overflow.button.getAttribute("aria-expanded"), "true");
      assert.equal(row.closest(".title-bar"), view.element);
      assert.deepEqual(
        Array.from(row.children),
        tiles.map((tile) => tile.getItem()),
      );
      assert.ok(isCloseTo(overflow.button.getBoundingClientRect().left, trigger.left, 1));
      assert.ok(isCloseTo(overflow.button.getBoundingClientRect().right, trigger.right, 1));
      const viewport = overflow.viewport.getBoundingClientRect();
      const logo = view.appIcon.getBoundingClientRect();
      const controls = view.chrome.windowButtonsElement.getBoundingClientRect();
      assert.ok(viewport.top < view.titleElement.getBoundingClientRect().bottom);
      if (theme === "macOS Tahoe") {
        assert.ok(viewport.left >= controls.right);
        assert.ok(viewport.right <= logo.left);
      } else {
        assert.ok(viewport.left >= logo.right);
        assert.ok(viewport.right <= controls.left);
      }
      tiles[0].getItem().click();
      assert.equal(click.mock.callCount(), 1);
      assert.equal(overflow.expanded, true);

      overflow.button.click();
      await settled(
        () => !overflow.expanded && Number(getComputedStyle(view.titleElement).opacity) === 1,
        "the collapsed controls restore the title",
      );
    });
  }

  it("returns to the full strip after widening without replacing any tile", async () => {
    createView();
    const tiles = addTiles();
    view.layout();
    view.controlOverflow.button.click();
    assert.equal(view.controlOverflow.expanded, true);

    view.element.style.width = "1600px";
    await settled(() => !view.controlOverflow.collapsed, "the full control strip fits again");
    assert.equal(view.controlOverflow.expanded, false);
    assert.deepEqual(
      Array.from(view.controlTilesElement.children),
      tiles.map((tile) => tile.getItem()),
    );
    assert.equal(view.controlTilesElement.inert, false);
    assert.equal(getComputedStyle(view.controlOverflow.button).display, "none");
  });

  it("keeps long titles clear of the toggle without oscillating between layouts", async () => {
    createView({ theme: "macOS Tahoe", platform: "darwin" });
    addTiles(3);
    view.chrome.setTitle("Signal Lab project with a long descriptive title ".repeat(8));
    view.layout();
    const overflow = view.controlOverflow;
    assert.equal(overflow.collapsed, true);
    const toggle = overflow.button.getBoundingClientRect();
    const title = view.titleElement.getBoundingClientRect();
    assert.ok(title.left >= toggle.right);
    assert.ok(title.right <= view.appIcon.getBoundingClientRect().left);
    for (let frame = 0; frame < 5; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      view.layout();
      assert.equal(overflow.collapsed, true);
    }
    assert.equal(getComputedStyle(view.titleElement).textOverflow, "ellipsis");
  });

  it("preserves editor focus when the pointer toggles controls", () => {
    const editor = document.createElement("input");
    globalThis.attachToDOM(editor);
    createView();
    addTiles();
    view.layout();
    editor.focus();
    const button = view.controlOverflow.button;
    for (const expanded of [true, false]) {
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
      button.dispatchEvent(down);
      assert.equal(down.defaultPrevented, true);
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
      assert.equal(view.controlOverflow.expanded, expanded);
      assert.equal(document.activeElement, editor);
    }
  });

  it("reflows when controls are added, resized, hidden and removed", async () => {
    createView({ width: 900 });
    const tiles = addTiles(1);
    view.layout();
    assert.equal(view.controlOverflow.collapsed, false);
    tiles.push(...addTiles(9));
    await settled(() => view.controlOverflow.collapsed, "new controls cause overflow");
    for (const tile of tiles) tile.getItem().style.width = "8px";
    await settled(() => !view.controlOverflow.collapsed, "smaller controls fit");
    for (const tile of tiles) tile.getItem().style.width = "60px";
    await settled(() => view.controlOverflow.collapsed, "larger controls cause overflow");
    for (const tile of tiles) tile.getItem().style.display = "none";
    await settled(() => !view.controlOverflow.collapsed, "hidden controls need no space");
    for (const tile of tiles) tile.destroy();
    await settled(
      () => getComputedStyle(view.controlOverflow.button).display === "none",
      "an empty strip has no overflow button",
    );
  });

  it("uses the final clipped title bounds for menu layout on the first frame", (t) => {
    createView({ width: 740 });
    addTiles(12);
    view.chrome.setTitle("Long descriptive project title ".repeat(20));
    const menu = view.getMenuBar();
    const available = t.mock.method(menu, "layout");
    view.layout();
    const bounds = view.titleElement.getBoundingClientRect();
    const expected = Math.floor(bounds.left - menu.element.getBoundingClientRect().left - 8);
    assert.ok(expected > 0);
    assert.equal(available.mock.calls.at(-1).arguments[0], expected);
    const visibility = view.titleElement.style.visibility;
    view.layout();
    assert.equal(view.titleElement.style.visibility, visibility);
    assert.equal(available.mock.calls.at(-1).arguments[0], expected);
  });

  it("does not remeasure the menu when only a tile's icon state changes", async (t) => {
    createView({ width: 900 });
    const tile = addTiles(1)[0].getItem();
    view.layout();
    await Promise.resolve();
    const schedule = t.mock.method(view.controlOverflow, "scheduleLayout");
    tile.textContent = "2";
    tile.setAttribute("aria-pressed", "true");
    await Promise.resolve();
    assert.equal(schedule.mock.callCount(), 0);
  });

  it("allows scrolling all controls in an exceptionally narrow window", async () => {
    createView({ width: 420 });
    addTiles(20);
    view.layout();
    view.controlOverflow.button.click();
    const viewport = view.controlOverflow.viewport;
    await settled(
      () => viewport.clientWidth > 0 && viewport.scrollWidth > viewport.clientWidth,
      "the expanded strip scrolls within its available space",
    );
    const before = viewport.scrollLeft;
    viewport.scrollLeft = viewport.scrollWidth;
    assert.ok(viewport.scrollLeft > before);
    assert.ok(isCloseTo(view.chrome.windowButtonsElement.getBoundingClientRect().right, 420, 1));
  });

  async function scrollableStrip() {
    createView({ width: 420 });
    const tile = addTiles(30)[0].getItem();
    view.layout();
    view.controlOverflow.open();
    const viewport = view.controlOverflow.viewport;
    viewport.style.lineHeight = "24px";
    await settled(
      () => viewport.clientWidth > 0 && viewport.scrollWidth > 2 * viewport.clientWidth,
      "the expanded strip has at least one full page of overflow",
    );
    const wheel = (options) => {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...options });
      tile.dispatchEvent(event);
      return event;
    };
    return { viewport, tile, wheel };
  }

  it("uses the dominant axis and resolves wheel lines and pages horizontally", async () => {
    const { viewport, wheel } = await scrollableStrip();
    for (const [options, distance] of [
      [{ deltaX: 4, deltaY: 16 }, 16],
      [{ deltaX: 31, deltaY: -12 }, 31],
      [{ shiftKey: true, deltaY: 18 }, 18],
      [{ deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: 2 }, 48],
      [{ deltaMode: WheelEvent.DOM_DELTA_LINE, deltaX: 3 }, 72],
      [{ deltaMode: WheelEvent.DOM_DELTA_PAGE, deltaY: 1 }, viewport.clientWidth],
      [{ deltaMode: WheelEvent.DOM_DELTA_PAGE, deltaX: 1 }, viewport.clientWidth],
    ]) {
      viewport.scrollLeft = 0;
      assert.ok(wheel(options).defaultPrevented);
      assert.ok(Math.abs(viewport.scrollLeft - distance) <= 1, JSON.stringify(options));
    }
    wheel({ deltaMode: WheelEvent.DOM_DELTA_LINE, deltaX: -1 });
    assert.ok(Math.abs(viewport.scrollLeft - (viewport.clientWidth - 24)) <= 1);
  });

  it("respects already handled, native and zoom wheel events", async () => {
    const { viewport, tile, wheel } = await scrollableStrip();
    tile.addEventListener("wheel", (event) => event.preventDefault(), { once: true });
    assert.ok(wheel({ deltaY: 80 }).defaultPrevented);
    assert.equal(viewport.scrollLeft, 0);
    for (const options of [
      { ctrlKey: true, deltaY: 80 },
      { metaKey: true, deltaX: 80 },
      { cancelable: false, deltaX: 30 },
      { deltaZ: 80 },
    ]) {
      assert.equal(wheel(options).defaultPrevented, false);
      assert.equal(viewport.scrollLeft, 0);
    }
    view.controlOverflow.close();
    assert.equal(wheel({ deltaY: 80 }).defaultPrevented, false);
    assert.equal(viewport.scrollLeft, 0);
  });

  it("accumulates subpixel movement and reverses without overshooting the strip", async () => {
    const { viewport, wheel } = await scrollableStrip();
    const fraction = 0.25 / window.devicePixelRatio;
    for (let i = 0; i < 16; i++) wheel({ deltaY: -fraction });
    for (let i = 0; i < 16; i++) wheel({ deltaY: fraction });
    assert.ok(Math.abs(viewport.scrollLeft - 16 * fraction) <= 0.5 / window.devicePixelRatio);
    for (let i = 0; i < 16; i++) wheel({ deltaX: -fraction });
    assert.equal(viewport.scrollLeft, 0);
  });

  it("uses the new offset after another control scrolls the strip", async () => {
    const { viewport, wheel } = await scrollableStrip();
    wheel({ deltaY: 24 });
    viewport.scrollLeft = 120;
    wheel({ deltaY: -24 });
    assert.ok(Math.abs(viewport.scrollLeft - 96) <= 1);
    view.controlOverflow.close();
    view.controlOverflow.open();
    wheel({ deltaX: 24 });
    assert.ok(Math.abs(viewport.scrollLeft - 24) <= 1);
  });

  it("preserves horizontal direction on a right-to-left strip", async () => {
    const { viewport, wheel } = await scrollableStrip();
    viewport.style.direction = "rtl";
    wheel({ deltaY: 48 });
    assert.ok(Math.abs(viewport.scrollLeft + 48) <= 1);
    wheel({ deltaX: 24 });
    assert.ok(Math.abs(viewport.scrollLeft + 24) <= 1);
  });

  it("keeps shared scrollbar chrome out of the animated strip while retaining scrolling", async () => {
    createView({ width: 420 });
    addTiles(20);
    view.element.style.setProperty("--title-bar-transition-slow", "500ms");
    view.layout();
    const overflow = view.controlOverflow;
    const manager = lumine.scrollbars.forDocument(document);
    const witness = document.createElement("div");
    witness.style.cssText = "position:fixed;left:0;top:100px;width:100px;height:40px;overflow:auto";
    const content = document.createElement("div");
    content.style.cssText = "width:400px;height:80px";
    witness.appendChild(content);
    globalThis.attachToDOM(witness);
    const unexpectedChrome = [];
    const chromeSelector = ".lumine-scrollbar, .lumine-scrollbar-overlay";
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node.nodeType === 1 &&
            (node.matches(chromeSelector) || node.querySelector(chromeSelector))
          ) {
            unexpectedChrome.push(node);
          }
        }
      }
    });
    observer.observe(overflow.slot, { childList: true, subtree: true });
    const expectNoChrome = () => {
      assert.equal(overflow.slot.querySelector(chromeSelector), null);
      assert.equal(manager.controllers.has(overflow.viewport), false);
      assert.equal(manager.controllers.has(view.controlTilesElement), false);
    };

    try {
      // Prove discovery is active rather than passing because the renderer's
      // shared manager was absent from this spec window.
      await settled(
        () => manager.controllers.has(witness),
        "shared scrollbars discover a real scrollport",
      );
      assert.equal(witness.classList.contains("lumine-scrollport"), true);
      let intermediateFrames = 0;
      let finished = false;
      overflow.open();
      for (let frame = 0; frame < 120; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        expectNoChrome();
        const width = overflow.viewport.getBoundingClientRect().width;
        const finalWidth = parseFloat(
          overflow.slot.style.getPropertyValue("--control-tiles-expanded-width"),
        );
        if (width > 0 && width < finalWidth - 0.5) intermediateFrames++;
        if (width > 0 && Math.abs(width - finalWidth) < 0.5) {
          finished = true;
          break;
        }
      }
      assert.ok(intermediateFrames > 0);
      assert.equal(finished, true);
      assert.equal(unexpectedChrome.length, 0);
      expectNoChrome();
      const viewport = overflow.viewport;
      assert.ok(viewport.scrollWidth > viewport.clientWidth);
      viewport.scrollLeft = viewport.scrollWidth;
      assert.ok(viewport.scrollLeft > 0);
      viewport.scrollLeft = 0;
      viewport.dispatchEvent(
        new WheelEvent("wheel", { deltaY: 80, bubbles: true, cancelable: true }),
      );
      assert.ok(viewport.scrollLeft > 0);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expectNoChrome();
      assert.equal(unexpectedChrome.length, 0);
    } finally {
      observer.disconnect();
      manager.controllers.get(witness)?.dispose();
      witness.remove();
    }
  });

  it("highlights and clicks real Quick Layout controls through native pointer input", async (t) => {
    await withQuickLayout({}, async ({ tile, parking, editorWindow }) => {
      assert.equal(view.controlOverflow.collapsed, true);
      view.controlOverflow.open();
      for (const wrapper of [view.controlOverflow.slot, view.controlOverflow.viewport])
        assert.equal(getComputedStyle(wrapper).getPropertyValue("-webkit-app-region"), "no-drag");
      await settled(
        () =>
          view.controlOverflow.viewport.clientWidth > 0 && getComputedStyle(tile).opacity === "1",
        "the original Quick Layout controls are revealed",
      );
      await nativeHover(parking);
      const restingColor = getComputedStyle(tile).backgroundColor;
      await nativeHover(tile);
      assert.equal(tile.matches(":hover"), true);
      assert.notEqual(getComputedStyle(tile).backgroundColor, restingColor);
      assert.notEqual(getComputedStyle(tile).backgroundColor, "rgba(0, 0, 0, 0)");
      const dispatch = t.mock.method(lumine.commands, "dispatch", () => true);
      const before = await editorWindow.getState();
      await nativePointer("mouseDown", tile);
      await nativePointer("mouseUp", tile);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        globalThis.callArgs(dispatch).filter((args) => args[1] === "quick-layout:toggle-left-dock"),
        [[editorWindow.getElement(), "quick-layout:toggle-left-dock"]],
      );
      assert.equal(view.controlOverflow.expanded, true);
      const after = await editorWindow.getState();
      assert.deepEqual(after.position, before.position);
      assert.deepEqual(after.size, before.size);
    });
  });

  it("reveals all tiles on hover and hides them after pointer activation without moving focus", async (t) => {
    await withQuickLayout({ width: 900, title: "Lab" }, async ({ tile, parking, editorWindow }) => {
      const otherTile = addTiles(1)[0].getItem();
      const fullScreen = view.controlTilesElement.querySelector(".quick-layout-full-screen");
      const tiles = [tile, otherTile, fullScreen];
      const allHaveOpacity = (opacity) =>
        tiles.every((item) => getComputedStyle(item).opacity === opacity);
      view.layout();
      assert.equal(view.controlOverflow.collapsed, false);
      const editor = document.createElement("input");
      globalThis.attachToDOM(editor);
      editor.focus();
      await nativeHover(parking);
      await settled(() => allHaveOpacity("0"), "all tiles start hidden");
      await nativeHover(tile);
      await settled(() => allHaveOpacity("1"), "the pointer reveals all tiles");
      const dispatch = t.mock.method(lumine.commands, "dispatch", () => true);
      await nativePointer("mouseDown", tile);
      await nativePointer("mouseUp", tile);
      await nativeHover(parking);
      assert.notEqual(document.activeElement, tile);
      assert.equal(view.controlTilesElement.matches(":focus-within"), false);
      assert.equal(view.controlTilesElement.matches(":hover"), false);
      await settled(() => allHaveOpacity("0"), "all tiles hide after the pointer leaves");
      assert.deepEqual(
        globalThis.callArgs(dispatch).filter((args) => args[1] === "quick-layout:toggle-left-dock"),
        [[editorWindow.getElement(), "quick-layout:toggle-left-dock"]],
      );
    });
  });

  it("preserves package-owned native controls and explicit keyboard semantics", async (t) => {
    createView({ width: 900 });
    view.chrome.setTitle("Lab");
    const explicit = document.createElement("title-bar-tile");
    explicit.tabIndex = 0;
    explicit.setAttribute("role", "button");
    explicit.textContent = "Package action";
    explicit.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      explicit.click();
    });
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Native action";
    const controls = [explicit, button];
    for (const item of controls) view.getControlTiles().addItem({ item });
    view.layout();
    assert.equal(view.controlOverflow.collapsed, false);
    const click = t.mock.fn();
    explicit.addEventListener("click", click);
    explicit.focus();
    assert.equal(getComputedStyle(button).opacity, "1");
    await nativeKey("Enter");
    await nativeKey(" ");
    assert.equal(click.mock.callCount(), 2);
    assert.equal(document.activeElement, explicit);
    button.focus();
    assert.equal(document.activeElement, button);
    view.deactivate();
    view = null;
    assert.equal(explicit.getAttribute("role"), "button");
    assert.equal(explicit.getAttribute("tabindex"), "0");
    assert.equal(button.hasAttribute("role"), false);
    assert.equal(button.hasAttribute("tabindex"), false);
  });

  it("preserves native pointer focus and activation inside a compound tile", async (t) => {
    createView({ width: 900 });
    view.chrome.setTitle("Lab");
    const item = document.createElement("title-bar-tile");
    const input = document.createElement("input");
    input.style.width = "70px";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Action";
    // Compound controls paint above the tile's full-height edge hit layer.
    for (const control of [input, button]) {
      control.style.position = "relative";
      control.style.zIndex = "1";
    }
    item.append(input, button);
    view.getControlTiles().addItem({ item });
    view.layout();
    await settled(() => input.getBoundingClientRect().width > 0, "the compound tile is laid out");
    assert.equal(view.controlOverflow.collapsed, false);
    assert.equal(item.hasAttribute("tabindex"), false);
    const click = t.mock.fn();
    button.addEventListener("click", click);
    for (const control of [input, button]) {
      await nativeHover(control);
      await nativePointer("mouseDown", control);
      await nativePointer("mouseUp", control);
      await settled(
        () => document.activeElement === control,
        `native pointer focus reaches the ${control.localName}`,
      );
      assert.equal(document.activeElement, control);
    }
    await settled(() => click.mock.callCount() === 1, "the native button click is delivered");
    assert.equal(click.mock.callCount(), 1);
  });

  it("keeps a tile's popup usable and lets Escape dismiss the popup first", () => {
    createView();
    const tiles = addTiles();
    view.layout();
    view.controlOverflow.button.click();
    const tile = tiles[0].getItem();
    popup = lumine.menu.showPopup({
      anchor: tile,
      ownerElement: tile,
      target: lumine.workspace.getElement(),
      template: [{ label: "Toggle Control", command: "title-bar:toggle" }],
      autoSelectFirstItem: true,
    });
    const surface = popup.handle.surface;
    surface.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    assert.equal(view.controlOverflow.expanded, true);
    assert.equal(popup.closed, false);
    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(popup.closed, true);
    assert.equal(view.controlOverflow.expanded, true);
    view.controlOverflow.button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(view.controlOverflow.expanded, false);
  });

  it("dismisses on an outside click and window blur", () => {
    createView();
    addTiles();
    view.layout();
    view.controlOverflow.button.click();
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    assert.equal(view.controlOverflow.expanded, false);
    view.controlOverflow.button.click();
    window.dispatchEvent(new Event("blur"));
    assert.equal(view.controlOverflow.expanded, false);
  });

  it("leaves plain tiles without added roles or tab stops throughout their lifecycle", async (t) => {
    createView();
    const tiles = addTiles(10, "title-bar-tile");
    const expectPlain = () => {
      for (const tile of tiles) {
        assert.equal(tile.getItem().hasAttribute("role"), false);
        assert.equal(tile.getItem().hasAttribute("tabindex"), false);
      }
    };
    expectPlain();
    view.layout();
    view.controlOverflow.open({ focus: true });
    await settled(() => view.controlOverflow.expanded, "the strip is revealed");
    expectPlain();
    const click = t.mock.fn();
    const item = tiles[0].getItem();
    item.addEventListener("click", click);
    for (const key of ["Enter", " "]) {
      item.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
    assert.equal(click.mock.callCount(), 0);
    tiles.push(...addTiles(1, "title-bar-tile"));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expectPlain();
    view.controlOverflow.close();
    expectPlain();
    view.deactivate();
    view = null;
    expectPlain();
  });
});
