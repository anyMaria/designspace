/** Capturing fails for a pointer that is gone or that never was (a tap that is passed on as a mouse
 * click): there is nothing to follow then. */
export function capturePointer(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // See above.
  }
}

export function releasePointer(element: Element, pointerId: number): void {
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
}
