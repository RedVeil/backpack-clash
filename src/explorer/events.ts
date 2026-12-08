/** The button that was clicked, including a click on something inside the button. */
export function eventButton(event: Event): { dataset: { [key: string]: string | undefined } } | null {
  const element = asElement(event.target)
  if (!element) return null
  const button = element.closest('button')
  if (typeof HTMLButtonElement !== 'undefined' && button instanceof HTMLButtonElement) return button
  if (typeof button === 'object' && button !== null && 'dataset' in button) {
    const dataset = (button as { dataset: unknown }).dataset
    if (typeof dataset === 'object' && dataset !== null) return { dataset: dataset as { [key: string]: string | undefined } }
  }
  return null
}

function asElement(target: EventTarget | null): { closest: (selector: string) => unknown } | null {
  if (typeof Element !== 'undefined' && target instanceof Element) return target
  if (typeof target === 'object' && target !== null && typeof (target as { closest?: unknown }).closest === 'function') {
    return target as unknown as { closest: (selector: string) => unknown }
  }
  return null
}
