// Turns a value into JavaScript source that is safe to paste into code run in the page (webContents.executeJavaScript).
// JSON.stringify alone is not enough to be safe inside a <script> block or old engines: it leaves < > and U+2028/9 as they
// are, so they are escaped here as well. The result is still a valid JS literal that evaluates to the same value.
const ESCAPES = {
  '<': '\\u003C',
  '>': '\\u003E',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\0': '\\0',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029'
}

function escapeUnsafeChars(str) {
  return str.replace(/[<>\b\f\n\r\t\0\u2028\u2029]/g, (ch) => ESCAPES[ch])
}

function jsLiteral(value) {
  return escapeUnsafeChars(JSON.stringify(value))
}

module.exports = { jsLiteral }