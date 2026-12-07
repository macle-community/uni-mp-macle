/**
 * Option-sanitizing adapter factory for APIs with unsupported WeChat-only parameters.
 */

export function buildOptionSanitizerAdapter(maMethod: string, unsupportedKeys: string[]): string {
  const deletes = unsupportedKeys.map((k) => `delete o[${JSON.stringify(k)}];`).join(' ');
  return `(function(opts) {
  if (!opts || typeof opts !== "object") {
    return ma.${maMethod}(opts);
  }
  var o = Object.assign({}, opts);
  ${deletes}
  return ma.${maMethod}(o);
})`;
}
