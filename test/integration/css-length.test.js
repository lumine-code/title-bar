const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const resolveCSSLength = require("../../lib/css-length");

describe("title-bar CSS lengths", () => {
  it("resolves em and calc lengths using the title bar's font size", () => {
    const element = document.createElement("div");
    element.style.fontSize = "20px";
    globalThis.attachToDOM(element);
    try {
      const children = element.childElementCount;
      assert.equal(resolveCSSLength(element, "1.5em", 8), 30);
      assert.equal(resolveCSSLength(element, "calc(1em + 4px)", 8), 24);
      assert.equal(element.childElementCount, children);
    } finally {
      element.remove();
    }
  });

  it("uses the fallback for empty, invalid or intrinsic sizes rather than measuring auto width", () => {
    const element = document.createElement("div");
    element.style.width = "500px";
    globalThis.attachToDOM(element);
    try {
      for (const value of ["", " ", "invalid", "auto", "inherit"]) {
        assert.equal(resolveCSSLength(element, value, 8), 8);
      }
      assert.equal(resolveCSSLength(element, "0", 8), 0);
      assert.equal(element.childElementCount, 0);
    } finally {
      element.remove();
    }
  });

  it("resolves detached pixel values and falls back for lengths that require layout", () => {
    const element = document.createElement("div");
    assert.equal(resolveCSSLength(element, " 12.5px ", 8), 12.5);
    assert.equal(resolveCSSLength(element, "0", 8), 0);
    assert.equal(resolveCSSLength(element, "2em", 8), 8);
    assert.equal(resolveCSSLength(element, "calc(10px + 5px)", 8), 8);
    assert.equal(resolveCSSLength(element, "-1px", 8), 8);
  });
});
