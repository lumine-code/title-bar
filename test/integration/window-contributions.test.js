const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { ipcRenderer } = require("electron");

describe("Title bar window contributions", () => {
  let service, leases;
  beforeEach(async () => {
    service = (await lumine.packages.activatePackage("title-bar")).mainModule.provideTitleBar();
    leases = [];
  });
  afterEach(async () => {
    for (const lease of leases) lease.dispose();
    await lumine.workspace.discardEditorWindows();
  });

  it("hosts independent chrome and reattaches additional windows through the logo", async (t) => {
    const workspace = lumine.workspace;
    const first = await workspace.openEditorWindow({ show: false });
    const records = [];
    const disposed = t.mock.fn();
    const registration = service.addItem({
      windows: "all",
      create: (context) => {
        const element = context.document.createElement("title-bar-tile");
        records.push({ ...context, element });
        return { element, dispose: disposed };
      },
    });
    leases.push(registration);
    const second = await workspace.openEditorWindow({ show: false });
    assert.deepEqual(
      records.map((entry) => entry.window),
      workspace.getWindows(),
    );
    for (const window of workspace.getWindows()) {
      assert.equal(window.getElement().querySelectorAll(".title-bar").length, 1);
      assert.equal(window.getElement().querySelector(".attach-window"), null);
    }
    const attachWindowResult = workspace.getMainWindow();
    const attach = t.mock.method(workspace, "attachWindow", async () => attachWindowResult);
    const logo = first.getElement().querySelector(".app-icon");
    assert.equal(logo.getAttribute("aria-label"), "Attach to Main Window");
    assert.equal(logo.title, "Attach to Main Window");
    logo.querySelector("img").click();
    assert.deepEqual(
      attach.mock.calls.map((call) => call.arguments),
      [[first]],
    );
    await workspace.releaseEditorWindow(second);
    assert.equal(disposed.mock.callCount(), 1);
    registration.dispose();
    assert.equal(disposed.mock.callCount(), 3);
  });

  it("reattaches the actual pane and editor when clicking the visible logo", async (t) => {
    const workspace = lumine.workspace;
    globalThis.attachToDOM(workspace.getElement());
    const editor = await workspace.open("");
    editor.setText("Logo reattachment");
    const pane = workspace.paneForItem(editor);
    const extra = await workspace.detachPane(pane);
    const logo = extra.getElement().querySelector(".app-icon");
    const bounds = logo.getBoundingClientRect();
    const target = extra
      .getDocument()
      .elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
    assert.equal(target.closest(".app-icon"), logo);
    assert.equal(getComputedStyle(logo).getPropertyValue("-webkit-app-region"), "no-drag");
    const attach = t.mock.method(workspace, "attachWindow");
    target.click();
    assert.deepEqual(
      attach.mock.calls.map((call) => call.arguments),
      [[extra]],
    );
    await attach.mock.calls.at(-1).result;
    assert.ok(!workspace.getWindows().includes(extra));
    assert.equal(workspace.paneForItem(editor), pane);
    assert.ok(workspace.getMainWindow().getEditorContainer().getPanes().includes(pane));
    assert.equal(editor.getText(), "Logo reattachment");
    assert.equal(editor.getElement().ownerDocument, workspace.getMainWindow().getDocument());
  });

  it("enlarges the logo on focus and activates it with Enter and Space", async (t) => {
    const workspace = lumine.workspace;
    const workspaceElement = workspace.getMainWindow().getElement();
    globalThis.attachToDOM(workspaceElement);
    const logo = workspaceElement.querySelector("button.app-icon.icon-button");
    const image = logo.querySelector("img");
    image.style.transition = "none";
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => true);
    logo.focus();
    assert.equal(document.activeElement, logo);

    for (const keyCode of ["Enter", "Space"]) {
      dispatch.mock.resetCalls();
      // Electron input injection sends the keypress separately from keydown.
      for (const type of ["keyDown", "char", "keyUp"]) {
        await ipcRenderer.invoke("lumine:window", "sendInputEvent", { type, keyCode });
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        dispatch.mock.calls
          .map((call) => call.arguments)
          .filter(([, command]) => command === "application:about"),
        [[workspaceElement, "application:about"]],
        keyCode,
      );
    }
    assert.equal(logo.matches(":focus-visible"), true);
    assert.ok(!logo.classList.contains("btn"));
    assert.equal(getComputedStyle(image).scale, "1.08");
  });

  it("keeps the main window logo's About action", (t) => {
    const workspace = lumine.workspace;
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => true);
    const attach = t.mock.method(workspace, "attachWindow", () => {});
    const logo = workspace.getMainWindow().getElement().querySelector(".app-icon");
    assert.equal(logo.title, "About");
    logo.querySelector("img").click();
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments),
      [[workspace.getMainWindow().getElement(), "application:about"]],
    );
    assert.equal(attach.mock.callCount(), 0);
  });

  it("keeps default contributions in main and retires the provider generation", async () => {
    const created = [];
    leases.push(
      service.addItem({
        create: ({ document, window }) => {
          created.push(window);
          return { element: document.createElement("title-bar-tile"), dispose() {} };
        },
      }),
    );
    await lumine.workspace.openEditorWindow({ show: false });
    assert.deepEqual(created, [lumine.workspace.getMainWindow()]);
    await lumine.packages.deactivatePackage("title-bar");
    await lumine.packages.activatePackage("title-bar");
    assert.throws(
      () => service.addItem({ create: () => ({}) }),
      (error) => error instanceof Error && /disposed/.test(error.message),
    );
  });
  it("uses the session launch color in every physical window", async (t) => {
    const dev = t.mock.method(lumine.window, "isDevMode", () => false);
    const safe = t.mock.method(lumine.window, "isSafeMode", () => false);
    for (const [devMode, safeMode, file] of [
      [false, false, "lumine.svg"],
      [true, false, "lumine-dev.svg"],
      [true, true, "lumine-safe.svg"],
    ]) {
      dev.mock.mockImplementation(() => devMode);
      safe.mock.mockImplementation(() => safeMode);
      const extra = await lumine.workspace.openEditorWindow({ show: false });
      const logo = extra.getElement().querySelector(".app-icon img");
      assert.equal(logo.src.endsWith(`/resources/app-icons/${file}`), true);
      await conditionPromise(() => logo.complete);
      assert.equal(logo.naturalWidth, 128);
    }
  });
});
