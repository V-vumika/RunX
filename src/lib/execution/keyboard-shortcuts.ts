/** Only plain arrows outside editing surfaces belong to global execution controls. */
export function getExecutionStepShortcut(event: KeyboardEvent, activeElement: Element | null) {
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return null;
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;

  // Monaco can focus a native EditContext div, not just a textarea/contenteditable.
  // composedPath also catches editor input retargeted through a shadow root.
  for (const target of [...event.composedPath(), activeElement]) {
    const element = target as Element | null;
    if (typeof element?.closest === "function" && element.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), .monaco-editor")) {
      return null;
    }
  }
  return event.key === "ArrowRight" ? "forward" : "backward";
}
