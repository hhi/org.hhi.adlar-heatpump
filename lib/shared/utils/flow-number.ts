/**
 * Number from a Flow card text field (v3.18.0).
 *
 * Tokens arrive as a number or as text with a point. A value typed by hand can have a decimal comma
 * ("21,5"), which parseFloat would cut off to 21.
 */
// eslint-disable-next-line import/prefer-default-export
export function parseFlowNumber(value: number | string): number {
  return typeof value === 'number' ? value : parseFloat(value.replace(',', '.'));
}
