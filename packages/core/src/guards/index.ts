/** Exports the narrowing predicates over unknown shared by message and file parsers. */
export { isRecord } from "./record.js";
export {
  isBoolean,
  isCount,
  isIsoTimestamp,
  isNonBlankString,
  isNonEmptyString,
  isNonEmptyStringList,
  isNumber,
  isOneOf,
  isOptional,
  isString,
  isStringArray,
  isStringUpTo,
  isTimestamp,
  parseString,
} from "./primitives.js";
