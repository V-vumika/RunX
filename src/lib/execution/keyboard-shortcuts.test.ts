import { describe, expect, it, vi } from "vitest";
import { getExecutionStepShortcut } from "./keyboard-shortcuts";

function keyEvent(key: string, options: Partial<KeyboardEvent> = {}) {
  return {
    key, defaultPrevented: false, isComposing: false,
    ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
    composedPath: () => [], preventDefault: vi.fn(), stopPropagation: vi.fn(),
    ...options,
  } as unknown as KeyboardEvent;
}

/** DOM-shaped fixtures keep these dispatch tests independent of a browser dependency. */
function target(selector: string) {
  return { closest: (selectors: string) => selectors.includes(selector) ? {} : null } as unknown as Element;
}

describe("global execution shortcuts", () => {
  it("keeps plain arrow stepping outside the editor", () => {
    expect(getExecutionStepShortcut(keyEvent("ArrowRight"), null)).toBe("forward");
    expect(getExecutionStepShortcut(keyEvent("ArrowLeft"), null)).toBe("backward");
  });

  it.each(["x", "c", "v"])("leaves Ctrl/Cmd+%s and shifted variants to native clipboard handling", (key) => {
    for (const modifier of ["ctrlKey", "metaKey"] as const) {
      for (const shiftKey of [false, true]) {
        const event = keyEvent(key, { [modifier]: true, shiftKey });
        expect(getExecutionStepShortcut(event, null)).toBeNull();
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(event.stopPropagation).not.toHaveBeenCalled();
      }
    }
  });

  it.each([" ", "Spacebar", "Tab", "a", "Enter"])("does not intercept typing/indentation key %j", (key) => {
    const event = keyEvent(key);
    expect(getExecutionStepShortcut(event, null)).toBeNull();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it.each(["input", "textarea", "select", "[contenteditable]", ".monaco-editor"])("leaves arrows inside %s to that editing surface", (selector) => {
    const element = target(selector);
    expect(getExecutionStepShortcut(keyEvent("ArrowRight", { composedPath: () => [element] }), null)).toBeNull();
    expect(getExecutionStepShortcut(keyEvent("ArrowLeft"), element)).toBeNull();
  });

  it("recognizes Monaco's EditContext div and shadow-retargeted input even when activeElement is not editable", () => {
    const shadowHost = target("unrelated-host");
    const editorSurface = target(".monaco-editor");
    expect(getExecutionStepShortcut(keyEvent("ArrowRight", {
      composedPath: () => [editorSurface, shadowHost],
    }), shadowHost)).toBeNull();
  });

  it.each(["ctrlKey", "metaKey", "altKey", "shiftKey", "defaultPrevented", "isComposing"] as const)("does not hijack arrows when %s is set", (flag) => {
    expect(getExecutionStepShortcut(keyEvent("ArrowRight", { [flag]: true }), null)).toBeNull();
  });
});
