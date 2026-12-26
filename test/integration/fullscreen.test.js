const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Title bar in full screen", () => {
  let fixtures;

  beforeEach(async () => {
    fixtures = [];
    await lumine.packages.activatePackage("title-bar");
  });

  afterEach(() => {
    for (const { view, events } of fixtures) {
      view.deactivate();
      events.dispose();
    }
  });

  async function createView(
    t,
    { theme = "Windows 11", platform = "win32", width = 1000, fullScreen = false } = {},
  ) {
    // Lifecycle specs can unload the package, so use its current generation.
    const { TitleBarView } = require("../../lib/view");
    const { Config } = require("../../lib/types");
    const { Emitter } = require("lumine");
    const events = new Emitter();
    const state = { fullScreen, maximized: false, visible: true };
    const mainWindow = lumine.workspace.getMainWindow();
    // Native state is supplied by an independent controller for each view;
    // no test enters full screen or changes the user's actual native window.
    const editorWindow = {
      getDocument: () => document,
      getElement: () => mainWindow.getElement(),
      getEditorContainer: () => mainWindow.getEditorContainer(),
      isMain: () => true,
      getState: async () => ({ ...state }),
      onDidMaximize: (callback) => events.on("maximize", callback),
      onDidUnmaximize: (callback) => events.on("unmaximize", callback),
      onDidEnterFullScreen: (callback) => events.on("enter-full-screen", callback),
      onDidLeaveFullScreen: (callback) => events.on("leave-full-screen", callback),
      onDidFocus: (callback) => events.on("focus", callback),
      onDidBlur: (callback) => events.on("blur", callback),
      setSheetOffset: t.mock.fn(async () => {}),
      maximize: t.mock.fn(async () => {}),
      unmaximize: t.mock.fn(async () => {}),
    };
    const config = new Config();
    config.autoHide = false;
    config.windowControlTheme = theme;
    const view = new TitleBarView(config, { platform, editorWindow });
    const fixture = {
      view,
      events,
      editorWindow,
      async setFullScreen(value) {
        state.fullScreen = value;
        events.emit(value ? "enter-full-screen" : "leave-full-screen");
        await waitForFrames(() => view.chrome.windowState.fullscreen === value, {
          description: `the title bar receives full screen state ${value}`,
        });
        view.layout();
      },
    };
    fixtures.push(fixture);
    Object.assign(view.element.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: `${width}px`,
      zIndex: "100000",
    });
    view.element.style.setProperty("--title-bar-transition-normal", "0s");
    view.element.style.setProperty("--title-bar-transition-slow", "0s");
    view.chrome.setTitle("Fullscreen");
    globalThis.attachToDOM(view.element);
    await view.chrome.syncWindowState();
    view.layout();
    return fixture;
  }

  function addTile(view, width = 32) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "A";
    button.style.width = `${width}px`;
    view.getControlTiles().addItem({ item: button, priority: 0 });
    return button;
  }

  function expectVisible(element) {
    assert.ok(element.getBoundingClientRect().width > 0);
    assert.ok(element.getBoundingClientRect().height > 0);
    assert.equal(getComputedStyle(element).visibility, "visible");
    assert.ok(Number(getComputedStyle(element).opacity) > 0);
  }

  function expectWindowButtonsHidden(view) {
    const container = view.chrome.windowButtonsElement;
    assert.equal(getComputedStyle(container).display, "none");
    assert.equal(container.getBoundingClientRect().width, 0);
    for (const button of Object.values(view.windowControls)) {
      assert.equal(button.getClientRects().length, 0);
    }
  }

  for (const platform of ["win32", "linux", "darwin"]) {
    for (const theme of ["Windows 11", "GNOME", "macOS Tahoe"]) {
      it(`keeps the ${theme} bar usable without window buttons on ${platform}`, async (t) => {
        const fixture = await createView(t, { theme, platform });
        const { view, editorWindow } = fixture;
        const tile = addTile(view);
        const click = t.mock.fn();
        tile.addEventListener("click", click);
        view.layout();
        const originalHeight = view.element.getBoundingClientRect().height;
        expectVisible(view.chrome.windowButtonsElement);

        await fixture.setFullScreen(true);

        assert.equal(view.isTitleBarVisible(), true);
        expectVisible(view.element);
        assert.equal(view.element.getBoundingClientRect().height, originalHeight);
        expectWindowButtonsHidden(view);
        for (const element of [view.appIcon, view.titleElement]) expectVisible(element);
        assert.equal(view.controlOverflow.collapsed, false);
        tile.focus();
        expectVisible(tile);
        tile.click();
        assert.equal(click.mock.callCount(), 1);
        const menu = view.getMenuBar();
        if (platform === "darwin") {
          assert.equal(menu, null);
        } else {
          expectVisible(menu.element);
          assert.equal(menu.element.classList.contains("no-menu-bar"), false);
          expectVisible(
            menu.element.querySelector(".menu-label:not(.overflow-menu-label):not(.overflowed)"),
          );
        }
        await view.chrome.toggleMaximized();
        assert.equal(editorWindow.maximize.mock.callCount(), 0);
        assert.equal(editorWindow.unmaximize.mock.callCount(), 0);

        await fixture.setFullScreen(false);

        assert.equal(view.isTitleBarVisible(), true);
        expectVisible(view.chrome.windowButtonsElement);
        for (const button of Object.values(view.windowControls)) expectVisible(button);
        assert.equal(view.windowControls.maximize.classList.contains("disabled"), false);
        expectVisible(tile);
      });
    }

    it(`preserves manual visibility and allows toggling the bar in full screen on ${platform}`, async (t) => {
      const fixture = await createView(t, { platform });
      const { view } = fixture;
      view.setTitleBarVisible(false);

      await fixture.setFullScreen(true);

      assert.equal(view.isTitleBarVisible(), false);
      assert.equal(getComputedStyle(view.element).display, "none");
      view.setTitleBarVisible(true);
      expectVisible(view.element);
      expectWindowButtonsHidden(view);
      view.setTitleBarVisible(false);

      await fixture.setFullScreen(false);

      assert.equal(view.isTitleBarVisible(), false);
      assert.equal(getComputedStyle(view.element).display, "none");
      view.setTitleBarVisible(true);
      expectVisible(view.element);
      expectVisible(view.chrome.windowButtonsElement);
    });
  }

  it("applies an initially full screen window state before the first transition", async (t) => {
    const { view } = await createView(t, { fullScreen: true });

    expectVisible(view.element);
    expectWindowButtonsHidden(view);
  });

  it("keeps each window's full screen state independent", async (t) => {
    const first = await createView(t);
    const second = await createView(t);

    await first.setFullScreen(true);

    expectWindowButtonsHidden(first.view);
    expectVisible(second.view.chrome.windowButtonsElement);
    await second.setFullScreen(true);
    await first.setFullScreen(false);

    expectVisible(first.view.chrome.windowButtonsElement);
    expectWindowButtonsHidden(second.view);
    expectVisible(first.view.element);
    expectVisible(second.view.element);
  });

  it("preserves menu auto-hide and logo reveal in full screen", async (t) => {
    const fixture = await createView(t);
    const { view } = fixture;
    const menu = view.getMenuBar();
    view.setAutoHide(true);
    menu.blur();

    await fixture.setFullScreen(true);

    assert.equal(view.getConfigState().autoHide, true);
    assert.equal(menu.element.classList.contains("no-menu-bar"), true);
    view.appIcon.dispatchEvent(new MouseEvent("mouseenter"));
    assert.equal(menu.element.classList.contains("no-menu-bar"), false);
    expectVisible(menu.element);
    menu.blur();
    assert.equal(menu.element.classList.contains("no-menu-bar"), true);
    expectVisible(view.element);
  });

  for (const theme of ["Windows 11", "macOS Tahoe"]) {
    it(`uses the space released by ${theme} window buttons for control tiles`, async (t) => {
      const fixture = await createView(t, { theme, width: 480 });
      const { view } = fixture;
      const tiles = Array.from({ length: 4 }, () => addTile(view, 40));
      view.layout();
      assert.equal(view.controlOverflow.collapsed, true);
      assert.equal(view.controlOverflow.button.hidden, false);

      await fixture.setFullScreen(true);

      assert.equal(view.controlOverflow.collapsed, false);
      assert.equal(view.controlOverflow.button.hidden, true);
      tiles[0].focus();
      for (const tile of tiles) expectVisible(tile);

      await fixture.setFullScreen(false);

      assert.equal(view.controlOverflow.collapsed, true);
      assert.equal(view.controlOverflow.button.hidden, false);
      assert.equal(view.controlOverflow.viewport.inert, true);
    });
  }
});
