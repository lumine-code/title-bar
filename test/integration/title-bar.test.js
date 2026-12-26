const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { ControlTiles } = require("../../lib/control-tiles");
const { TitleBarChrome } = require("../../lib/title-bar-chrome");
const { Config } = require("../../lib/types");
const manifest = require("../../package.json");
const {
  TitleBarView,
  calculateAvailableMenuWidth,
  rectanglesIntersect,
  resolveLaunchMode,
  resolveLaunchIconFile,
} = require("../../lib/view");

describe("Title Bar package", () => {
  let workspaceElement;
  let pack;

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    pack = await lumine.packages.activatePackage("title-bar");
  });

  it("owns the frameless window chrome", () => {
    const titleBar = workspaceElement.querySelector(".title-bar");

    assert.ok(titleBar instanceof HTMLElement);
    assert.ok(titleBar.querySelector(".app-icon") instanceof HTMLElement);
    assert.ok(titleBar.querySelector(".custom-title") instanceof HTMLElement);
    assert.ok(titleBar.querySelector(".btn-minimize") instanceof HTMLElement);
    assert.ok(titleBar.querySelector(".btn-maximize") instanceof HTMLElement);
    assert.ok(titleBar.querySelector(".btn-close") instanceof HTMLElement);
  });

  it("names window buttons for accessibility and uses native captions on Windows", () => {
    const buttons = workspaceElement.querySelectorAll(".title-bar .window-buttons button");

    assert.equal(
      Array.from(buttons).some((button) => button.classList.contains("icon-button")),
      false,
    );
    assert.deepEqual(
      Array.from(buttons, (button) => button.getAttribute("aria-label")),
      ["Minimize window", "Maximize window", "Close window"],
    );
    if (process.platform === "win32") {
      assert.deepEqual(
        Array.from(buttons, (button) => button.title),
        ["Minimize", "Maximize", "Close"],
      );
    } else {
      for (const button of buttons) assert.equal(button.hasAttribute("title"), false);
    }
    for (const button of buttons) {
      assert.equal(button.hasAttribute("data-original-title"), false);
    }
  });

  it("names the app icon for accessibility without attaching a tooltip", (t) => {
    const addTooltip = t.mock.method(lumine.tooltips, "add", () => {});
    const chrome = new TitleBarChrome({
      controller: { getState: async () => ({}) },
      onDidActivateAppIcon() {},
      appIconLabel: "Lumine",
    });

    assert.equal(chrome.appIcon.getAttribute("aria-label"), "Lumine");
    assert.equal(addTooltip.mock.callCount(), 0);
    chrome.destroy();
  });

  it("has no menu-backend or native-title-bar configuration", () => {
    assert.deepEqual(Object.keys(manifest.configSchema), [
      "controlTheme",
      "autoHide",
      "altGivesFocus",
    ]);
    assert.equal(manifest.configSchema.customMenus, undefined);
    assert.equal(manifest.configSchema.customContextMenus, undefined);
    assert.partialDeepStrictEqual(manifest.configSchema.autoHide, {
      type: "boolean",
      default: true,
    });
    assert.partialDeepStrictEqual(manifest.configSchema.altGivesFocus, {
      type: "boolean",
      default: true,
    });
    assert.equal(manifest.dependencies, undefined);
  });

  it("mounts core's menu bar on Windows and Linux only", () => {
    const menuBar = workspaceElement.querySelector(".title-bar-menu-bar");

    if (process.platform === "darwin") {
      assert.equal(menuBar, null);
      assert.equal(window.titleBar.titleBarView.getMenuBar(), null);
    } else {
      assert.ok(menuBar instanceof HTMLElement);
      assert.equal(menuBar, window.titleBar.titleBarView.getMenuBar().element);
    }
  });

  for (const controlTheme of ["Windows 11", "GNOME", "macOS Tahoe"]) {
    it(`keeps the logo clickable at the ${controlTheme} window corner and menu at the top edge`, (t) => {
      const config = new Config();
      config.autoHide = false;
      config.windowControlTheme = controlTheme;
      const view = new TitleBarView(config, { platform: "win32" });
      Object.assign(view.element.style, {
        position: "fixed",
        top: "0",
        left: "0",
        width: "800px",
        zIndex: "2147483647",
      });
      globalThis.attachToDOM(view.element);
      const menuBar = view.getMenuBar();

      try {
        const iconRect = view.appIcon.getBoundingClientRect();
        const trailing = controlTheme === "macOS Tahoe";
        const edgeX = trailing ? 799 : 0;
        const dispatch = t.mock.method(lumine.commands, "dispatch", () => true);
        const iconPoints = [
          [edgeX, 0],
          [edgeX, Math.floor((iconRect.top + iconRect.bottom) / 2)],
          [Math.floor((iconRect.left + iconRect.right) / 2), 0],
          [
            trailing ? Math.floor(iconRect.left) : Math.ceil(iconRect.right) - 1,
            Math.floor((iconRect.top + iconRect.bottom) / 2),
          ],
        ];
        for (const [x, y] of iconPoints) {
          const target = document.elementFromPoint(x, y);
          assert.equal(target?.closest?.(".app-icon"), view.appIcon);
          target.click();
        }
        assert.deepEqual(
          dispatch.mock.calls.map((call) => call.arguments),
          iconPoints.map(() => [lumine.workspace.getElement(), "application:about"]),
        );
        const labels = Array.from(
          menuBar.element.querySelectorAll(
            ".menu-label:not(.overflow-menu-label):not(.overflowed)",
          ),
        );
        assert.ok(labels.length > 1);
        const secondRect = labels[1].getBoundingClientRect();
        const edgeTarget = document.elementFromPoint(
          Math.floor((secondRect.left + secondRect.right) / 2),
          0,
        );
        const edgeLabel = edgeTarget?.closest?.(".menu-label");

        assert.ok(iconRect.top === 0);
        assert.equal(trailing ? iconRect.right : iconRect.left, trailing ? 800 : 0);
        const imageRect = view.appIcon.querySelector("img").getBoundingClientRect();
        assert.equal(
          trailing ? iconRect.right - imageRect.right : imageRect.left - iconRect.left,
          8,
        );
        assert.equal(imageRect.width, 24);
        const menuRect = menuBar.element.getBoundingClientRect();
        assert.equal(
          trailing ? imageRect.left - menuRect.right : menuRect.left - imageRect.right,
          8,
        );
        assert.equal(
          getComputedStyle(view.appIcon).getPropertyValue("-webkit-app-region"),
          "no-drag",
        );
        assert.ok(secondRect.top === 0);
        assert.equal(edgeLabel, labels[1]);

        labels[0].click();
        edgeLabel.dispatchEvent(new MouseEvent("mouseenter"));
        assert.equal(menuBar.activeButton.element, labels[1]);
      } finally {
        menuBar.blur();
        view.deactivate();
      }
    });
  }

  it("keeps visually inset control tiles hit-testable at the top window edge", () => {
    const view = new TitleBarView(new Config(), { platform: "win32" });
    Object.assign(view.element.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "800px",
      zIndex: "2147483647",
    });
    globalThis.attachToDOM(view.element);
    const controlTiles = view.getControlTiles();
    const row = view.controlTilesElement;
    row.style.setProperty("--title-bar-item-bleed", "0px");
    const tile = document.createElement("button");
    tile.style.width = "28px";
    tile.style.height = "calc(100% - 6px)";
    tile.style.marginBlock = "3px";
    const handle = controlTiles.addItem({ item: tile, priority: -1 });

    try {
      tile.focus();
      const tileRect = tile.getBoundingClientRect();
      const edgeTarget = document.elementFromPoint(
        Math.floor((tileRect.left + tileRect.right) / 2),
        0,
      );

      assert.ok(tileRect.top > 0);
      assert.equal(edgeTarget?.closest?.(".title-bar-item"), tile);
    } finally {
      handle.destroy();
      view.deactivate();
    }
  });

  it("forwards menu settings to the core controller", (t) => {
    if (process.platform === "darwin") return;
    const menuBar = window.titleBar.titleBarView.getMenuBar();
    const setAutoHide = t.mock.method(menuBar, "setAutoHide");
    const setAltGivesFocus = t.mock.method(menuBar, "setAltGivesFocus");
    const previousAutoHide = lumine.config.get("title-bar.autoHide");
    const previousAltGivesFocus = lumine.config.get("title-bar.altGivesFocus");

    try {
      lumine.config.set("title-bar.autoHide", !previousAutoHide);
      lumine.config.set("title-bar.altGivesFocus", !previousAltGivesFocus);

      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          setAutoHide.mock.calls,
          [!previousAutoHide],
        ),
      );
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          setAltGivesFocus.mock.calls,
          [!previousAltGivesFocus],
        ),
      );
    } finally {
      lumine.config.set("title-bar.autoHide", previousAutoHide);
      lumine.config.set("title-bar.altGivesFocus", previousAltGivesFocus);
    }
  });

  it("focuses the core menu controller through title-bar:focus-menu", (t) => {
    if (process.platform === "darwin") return;
    const menuBar = window.titleBar.titleBarView.getMenuBar();
    const focus = t.mock.method(menuBar, "focus", () => {});

    lumine.commands.dispatch(workspaceElement, "title-bar:focus-menu");

    assert.ok(focus.mock.callCount() > 0);
  });

  it("reveals an auto-hidden menu from the app icon until the next action", () => {
    if (process.platform === "darwin") return;
    const view = window.titleBar.titleBarView;
    const menuBar = view.getMenuBar();
    view.setAutoHide(true);
    menuBar.blur();
    assert.ok(menuBar.element.classList.contains("no-menu-bar"));

    view.appIcon.dispatchEvent(new MouseEvent("mouseenter"));

    assert.ok(!menuBar.element.classList.contains("no-menu-bar"));

    view.appIcon.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
    assert.ok(!menuBar.element.classList.contains("no-menu-bar"));

    document.body.click();

    assert.ok(menuBar.element.classList.contains("no-menu-bar"));
  });

  it("keeps an auto-hidden menu visible while its popup is open", () => {
    if (process.platform === "darwin") return;
    const view = window.titleBar.titleBarView;
    const menuBar = view.getMenuBar();
    view.setAutoHide(true);
    menuBar.blur();
    view.appIcon.dispatchEvent(new MouseEvent("mouseenter"));
    const firstLabel = menuBar.element.querySelector(
      ".menu-label:not(.overflow-menu-label):not(.overflowed)",
    );

    firstLabel.click();
    menuBar.element.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));

    assert.notEqual(menuBar.popup, null);
    assert.ok(!menuBar.element.classList.contains("no-menu-bar"));

    menuBar.blur();
    assert.ok(menuBar.element.classList.contains("no-menu-bar"));
  });

  it("makes window:toggle-menu-bar toggle auto-hide on Windows and Linux", () => {
    if (process.platform === "darwin") return;
    const previous = lumine.config.get("title-bar.autoHide");

    try {
      lumine.commands.dispatch(workspaceElement, "window:toggle-menu-bar");
      assert.equal(lumine.config.get("title-bar.autoHide"), !previous);
    } finally {
      lumine.config.set("title-bar.autoHide", previous);
    }
  });

  it("lays out the core menu within the space before the centered title", (t) => {
    if (process.platform === "darwin") return;
    const view = window.titleBar.titleBarView;
    const menuBar = view.getMenuBar();
    const menuBounds = {
      left: 20,
      top: 0,
      right: 180,
      bottom: 32,
    };
    t.mock.method(menuBar.element, "getBoundingClientRect", () => menuBounds);
    const titleBounds = {
      left: 220,
      top: 0,
      right: 420,
      bottom: 32,
    };
    t.mock.method(view.titleElement, "getBoundingClientRect", () => titleBounds);
    t.mock.method(view.getThemeManager(), "isMenuOnTrailingEdge", () => false);
    const layout = t.mock.method(menuBar, "layout", () => {});

    view.layout();

    assert.ok(layout.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [192])));
  });

  it("reflows the menu on user-style gap additions, updates and removal without a theme switch", async (t) => {
    if (process.platform === "darwin") return;
    const view = window.titleBar.titleBarView;
    const menuBar = view.getMenuBar();
    globalThis.attachToDOM(workspaceElement);
    const menuBounds = {
      left: 40,
      top: 0,
      right: 700,
      bottom: 32,
    };
    t.mock.method(menuBar.element, "getBoundingClientRect", () => menuBounds);
    const titleBounds = {
      left: 360,
      top: 0,
      right: 440,
      bottom: 32,
    };
    t.mock.method(view.titleElement, "getBoundingClientRect", () => titleBounds);
    t.mock.method(view.getThemeManager(), "isMenuOnTrailingEdge", () => false);
    const layout = t.mock.method(menuBar, "layout", () => {});
    const previousFontSize = view.element.style.fontSize;
    view.element.style.fontSize = "20px";
    const themeSwitch = t.mock.fn();
    const subscription = lumine.themes.onDidChangeActiveThemes(themeSwitch);
    let stylesheet;
    const hasWidth = (width) => layout.mock.calls.at(-1)?.arguments[0] === width;
    try {
      view.layout();
      assert.equal(hasWidth(312), true);
      layout.mock.resetCalls();
      stylesheet = lumine.styles.addStyleSheet(
        ".title-bar { --title-bar-title-gap: calc(1em + 4px); }",
        { sourcePath: "title-bar-gap-spec", priority: 2 },
      );
      await waitForFrames(() => hasWidth(296), { description: "gap addition updates menu width" });
      layout.mock.resetCalls();
      lumine.styles.addStyleSheet(".title-bar { --title-bar-title-gap: 2em; }", {
        sourcePath: "title-bar-gap-spec",
        priority: 2,
      });
      await waitForFrames(() => hasWidth(280), { description: "gap update updates menu width" });
      layout.mock.resetCalls();
      stylesheet.dispose();
      stylesheet = null;
      await waitForFrames(() => hasWidth(312), { description: "gap removal restores menu width" });
      assert.equal(themeSwitch.mock.callCount(), 0);
    } finally {
      stylesheet?.dispose();
      subscription.dispose();
      view.element.style.fontSize = previousFontSize;
    }
  });

  it("sets intrinsic logo dimensions before styles load", () => {
    const logo = workspaceElement.querySelector(".title-bar .app-icon img");

    assert.equal(logo.getAttribute("width"), "24");
    assert.equal(logo.getAttribute("height"), "24");
  });

  it("uses the mode-appropriate Lumine logo", async () => {
    const logo = workspaceElement.querySelector(".title-bar .app-icon img");

    assert.match(logo.src.replace(/\\/g, "/"), /\/resources\/app-icons\/lumine-dev\.svg$/);
    await new Promise((resolve) => {
      if (logo.complete) return resolve();
      logo.addEventListener("load", resolve, { once: true });
      logo.addEventListener("error", resolve, { once: true });
    });
    assert.equal(logo.naturalWidth, 128);
  });

  it("prioritizes safe, source, and dev launch modes for the logo indicator", () => {
    assert.equal(resolveLaunchMode({ sourceMode: true, devMode: true, safeMode: true }), "safe");
    assert.equal(resolveLaunchMode({ sourceMode: false, devMode: false, safeMode: true }), "safe");
    assert.equal(resolveLaunchMode({ sourceMode: true, devMode: true, safeMode: false }), "source");
    assert.equal(resolveLaunchMode({ sourceMode: false, devMode: true, safeMode: false }), "dev");
    assert.equal(resolveLaunchMode({ sourceMode: false, devMode: false, safeMode: false }), null);
  });

  it("picks the icon file for each mode, safe outranking dev", () => {
    assert.equal(resolveLaunchIconFile({ devMode: false, safeMode: false }), "lumine.svg");
    assert.equal(resolveLaunchIconFile({ devMode: true, safeMode: false }), "lumine-dev.svg");
    assert.equal(resolveLaunchIconFile({ devMode: false, safeMode: true }), "lumine-safe.svg");
    assert.equal(resolveLaunchIconFile({ devMode: true, safeMode: true }), "lumine-safe.svg");
  });

  it("removes the chrome and destroys the core menu controller on deactivate", async (t) => {
    const menuBar = window.titleBar.titleBarView.getMenuBar();
    const destroy = menuBar ? t.mock.method(menuBar, "destroy") : null;

    await Promise.resolve(lumine.packages.deactivatePackage("title-bar"));

    assert.equal(workspaceElement.querySelector(".title-bar"), null);
    if (destroy) assert.ok(destroy.mock.callCount() > 0);
  });

  it("puts the title bar back when the package is activated again", async () => {
    await Promise.resolve(lumine.packages.deactivatePackage("title-bar"));
    await lumine.packages.activatePackage("title-bar");

    assert.equal(workspaceElement.querySelectorAll(".title-bar").length, 1);
  });

  it("provides the control-tile collection", () => {
    const service = pack.mainModule.provideTitleBar().forWindow(lumine.workspace.getMainWindow());

    assert.equal(service, window.titleBar.titleBarView.getControlTiles());
  });

  it("publishes control tiles before the deferred chrome mount", async () => {
    await lumine.packages.deactivatePackage("title-bar");

    const activation = lumine.packages.activatePackage("title-bar");
    let service;
    const subscription = lumine.packages.serviceHub.consume("title-bar", "^2.0.0", (value) => {
      service = value.forWindow(lumine.workspace.getMainWindow());
    });

    assert.notEqual(service, undefined);
    if (!service) {
      subscription.dispose();
      await activation;
      return;
    }

    const button = document.createElement("title-bar-tile");
    const tile = service.addItem({ item: button, priority: 10 });
    assert.equal(button.isConnected, false);

    await activation;

    assert.equal(
      workspaceElement.querySelector(".title-bar .control-tiles title-bar-tile"),
      button,
    );
    tile.destroy();
    subscription.dispose();
  });

  describe("macOS chrome", () => {
    let originalSetSheetOffset;
    let installedSetSheetOffset;

    beforeEach(() => {
      originalSetSheetOffset = lumine.window.setSheetOffset;
      if (typeof originalSetSheetOffset !== "function") {
        lumine.window.setSheetOffset = () => {};
        installedSetSheetOffset = true;
      }
    });

    afterEach(() => {
      if (installedSetSheetOffset) delete lumine.window.setSheetOffset;
      installedSetSheetOffset = false;
    });

    it("keeps the application menu native and tracks the HTML chrome height for sheets", (t) => {
      const setSheetOffset = t.mock.method(lumine.window, "setSheetOffset", () => {});
      const view = new TitleBarView(new Config(), { platform: "darwin" });
      const barBounds = {
        left: 0,
        top: 4,
        right: 800,
        bottom: 36,
        width: 800,
        height: 32,
      };
      t.mock.method(view.element, "getBoundingClientRect", () => barBounds);
      setSheetOffset.mock.resetCalls();

      view.updateSheetOffset({ force: true });

      assert.equal(view.getMenuBar(), null);
      assert.equal(view.element.querySelector(".title-bar-menu-bar"), null);
      assert.ok(setSheetOffset.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [32])));

      view.setTitleBarVisible(false);
      assert.ok(setSheetOffset.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [0])));

      setSheetOffset.mock.resetCalls();
      view.deactivate();
      assert.ok(setSheetOffset.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [0])));
    });

    it("preserves the AppleActionOnDoubleClick preference", async (t) => {
      const controller = {
        getState: async () => ({ fullscreen: false, maximized: false, visible: true }),
        getDoubleClickAction: async () => "Minimize",
        minimize: t.mock.fn(),
        maximize: t.mock.fn(),
      };
      const chrome = new TitleBarChrome({ controller, platform: "darwin" });

      await chrome.didDoubleClick({ target: chrome.titleElement });

      assert.ok(controller.minimize.mock.callCount() > 0);
      assert.equal(controller.maximize.mock.callCount(), 0);
      chrome.destroy();
    });
  });

  describe("layout helpers", () => {
    const menuRect = { left: 20, right: 780 };
    const titleRect = { left: 300, right: 500 };

    it("measures from the menu's anchored edge", () => {
      assert.equal(calculateAvailableMenuWidth(menuRect, titleRect, 8, false), 272);
      assert.equal(calculateAvailableMenuWidth(menuRect, titleRect, 8, true), 272);
    });

    it("never returns a negative width", () => {
      assert.ok(calculateAvailableMenuWidth({ left: 400, right: 450 }, titleRect, 8, false) === 0);
    });

    it("detects actual rectangle overlap", () => {
      assert.equal(
        rectanglesIntersect(
          { left: 0, right: 20, top: 0, bottom: 20 },
          { left: 10, right: 30, top: 10, bottom: 30 },
        ),
        true,
      );
      assert.equal(
        rectanglesIntersect(
          { left: 0, right: 10, top: 0, bottom: 10 },
          { left: 10, right: 20, top: 0, bottom: 10 },
        ),
        false,
      );
    });
  });

  describe("control tiles", () => {
    let controlTiles;

    beforeEach(() => {
      controlTiles = new ControlTiles(document.createElement("div"));
    });

    it("keeps tiles in priority order", () => {
      const last = document.createElement("button");
      const first = document.createElement("button");
      controlTiles.addItem({ item: last, priority: 20 });
      controlTiles.addItem({ item: first, priority: 10 });

      assert.equal(controlTiles.element.children[0], first);
      assert.equal(controlTiles.element.children[1], last);
    });

    it("stamps the tile class on a hosted element", () => {
      const button = document.createElement("button");
      controlTiles.addItem({ item: button, priority: 10 });

      assert.ok(button.classList.contains("title-bar-item"));
    });

    it("removes the class when the tile is destroyed", () => {
      const button = document.createElement("button");
      const tile = controlTiles.addItem({ item: button, priority: 10 });
      tile.destroy();

      assert.ok(!button.classList.contains("title-bar-item"));
    });

    it("stamps a group's tiles rather than the group", () => {
      const group = document.createElement("title-bar-tile-group");
      const first = document.createElement("title-bar-tile");
      const second = document.createElement("title-bar-tile");
      group.append(first, second);

      const tile = controlTiles.addItem({ item: group, priority: 10 });

      assert.ok(!group.classList.contains("title-bar-item"));
      assert.ok(first.classList.contains("title-bar-item"));
      assert.ok(second.classList.contains("title-bar-item"));

      tile.destroy();
      assert.ok(!first.classList.contains("title-bar-item"));
      assert.ok(!second.classList.contains("title-bar-item"));
    });

    it("leaves the other tiles alone when one is destroyed twice", () => {
      const first = document.createElement("button");
      const second = document.createElement("button");
      const firstTile = controlTiles.addItem({ item: first, priority: 1 });
      controlTiles.addItem({ item: second, priority: 2 });

      firstTile.destroy();
      firstTile.destroy();

      const remaining = controlTiles.getTiles();
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0].getItem(), second);
      assert.ok(second.classList.contains("title-bar-item"));
    });

    it("destroys every tile it holds", () => {
      const button = document.createElement("button");
      const tile = controlTiles.addItem({ item: button, priority: 10 });

      controlTiles.destroy();

      assert.ok(controlTiles.getTiles().length === 0);
      assert.ok(!button.classList.contains("title-bar-item"));
      assert.equal(button.parentElement, null);

      tile.destroy();
      assert.ok(controlTiles.getTiles().length === 0);
    });

    it("does not stamp nested layout elements", () => {
      const button = document.createElement("button");
      const inner = document.createElement("span");
      inner.classList.add("inline-block");
      button.appendChild(inner);

      controlTiles.addItem({ item: button, priority: 10 });

      assert.ok(button.classList.contains("title-bar-item"));
      assert.ok(!inner.classList.contains("title-bar-item"));
    });
  });
});
