describe("Detached title bar measurement", () => {
  let view;

  afterEach(async () => {
    view?.deactivate();
    await lumine.workspace.discardEditorWindows();
  });

  it("constructs its size observer in the title bar's presentation window", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const { TitleBarView } = require("../lib/view");
    const { Config } = require("../lib/types");
    view = new TitleBarView(new Config(), { platform: "win32", editorWindow: extra });
    expect(view.resizeObserver instanceof extra.getDOMWindow().ResizeObserver).toBeTrue();
  });

  it("keeps a layout requested during layout and retires it with the detached bar", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const { TitleBarView } = require("../lib/view");
    const { Config } = require("../lib/types");
    view = new TitleBarView(new Config(), { platform: "win32", editorWindow: extra });
    view.layoutFrame.cancel();
    const owner = extra.getDOMWindow();
    const request = spyOn(owner, "requestAnimationFrame").and.callThrough();
    const cancel = spyOn(owner, "cancelAnimationFrame").and.callThrough();
    const layout = spyOn(view, "layout").and.callFake(() => view.scheduleLayout());

    view.scheduleLayout();
    view.controlOverflow.scheduleLayout();
    expect(request).toHaveBeenCalledTimes(1);
    const first = request.calls.first();
    owner.cancelAnimationFrame(first.returnValue);
    first.args[0](10);
    expect(layout).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    const next = request.calls.mostRecent();
    view.deactivate();
    expect(cancel).toHaveBeenCalledWith(next.returnValue);
    next.args[0](20);
    expect(layout).toHaveBeenCalledTimes(1);
    expect(view.layoutFrame.pending).toBeFalse();
  });
});
