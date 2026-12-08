/**
 * SQL expressions shared by Insights (detecting numbers, dates and spelling variants stored as text) and by data cleaning
 * (#65, fixing them). Both must agree on what counts as a number, a date or the same label, so they use these.
 * `expr` is an SQL expression for the value (usually a quoted column); it is cast to text here.
 */

const asText = (expr: string): string => `CAST(${expr} AS VARCHAR)`

/** A number written as text ("1,234", "$5", "45%") as a DOUBLE; NULL when it is not one. */
export const numberFromText = (expr: string): string => `TRY_CAST(regexp_replace(trim(${asText(expr)}), '[,$€£%\\s]', '', 'g') AS DOUBLE)`

/** A date written as text as a DATE; NULL when it is not one. */
export const dateFromText = (expr: string): string => `TRY_CAST(trim(${asText(expr)}) AS DATE)`

/** What two spellings of one label share: case, surrounding space and runs of space are ignored. `expr` is already text. */
export const variantKey = (expr: string): string => `lower(trim(regexp_replace(${expr}, '\\s+', ' ', 'g')))`
