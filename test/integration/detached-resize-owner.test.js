const { describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("Detached title bar measurement", () => {
  let view;

  afterEach(async () => {
    view?.deactivate();
    await lumine.workspace.discardEditorWindows();
  });

  it("constructs its size observer in the title bar's presentation window", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const { TitleBarView } = require("../../lib/view");
    const { Config } = require("../../lib/types");
    view = new TitleBarView(new Config(), { platform: "win32", editorWindow: extra });
    assert.equal(view.resizeObserver instanceof extra.getDOMWindow().ResizeObserver, true);
  });

  it("keeps a layout requested during layout and retires it with the detached bar", async (t) => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const { TitleBarView } = require("../../lib/view");
    const { Config } = require("../../lib/types");
    view = new TitleBarView(new Config(), { platform: "win32", editorWindow: extra });
    view.layoutFrame.cancel();
    const owner = extra.getDOMWindow();
    const request = t.mock.method(owner, "requestAnimationFrame");
    const cancel = t.mock.method(owner, "cancelAnimationFrame");
    const layout = t.mock.method(view, "layout", () => view.scheduleLayout());

    view.scheduleLayout();
    view.controlOverflow.scheduleLayout();
    assert.equal(request.mock.callCount(), 1);
    const first = request.mock.calls[0];
    owner.cancelAnimationFrame(first.result);
    first.arguments[0](10);
    assert.equal(layout.mock.callCount(), 1);
    assert.equal(request.mock.callCount(), 2);
    const next = request.mock.calls.at(-1);
    view.deactivate();
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        cancel.mock.calls,
        [next.result],
      ),
    );
    next.arguments[0](20);
    assert.equal(layout.mock.callCount(), 1);
    assert.equal(view.layoutFrame.pending, false);
  });
});
