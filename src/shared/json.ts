/**
 * Saca el primer objeto JSON de un texto. Tolera texto alrededor, comas
 * sobrantes y respuestas cortadas: cierra lo que quedó abierto y, si hace
 * falta, retrocede hasta el último elemento completo.
 */
export function extractJson(text: string): unknown {
  let start = text.indexOf("{");
  while (start >= 0) {
    const end = matchingEnd(text, start);
    const parsed = end > 0 ? tryParse(text.slice(start, end + 1)) : closeTruncated(text.slice(start));
    if (isFilledObject(parsed)) return parsed;
    start = text.indexOf("{", start + 1);
    if (end < 0) break;
  }
  return null;
}

function isFilledObject(v: unknown): boolean {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length > 0;
}

function matchingEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(text.replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return null;
    }
  }
}

function closeTruncated(text: string): unknown {
  const stack: string[] = [];
  const cuts: { at: number; closers: string }[] = [];
  let inString = false;
  const closers = () => stack.slice().reverse().join("");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") stack.push("}");
    else if (c === "[") stack.push("]");
    else if (c === "}" || c === "]") {
      stack.pop();
      cuts.push({ at: i + 1, closers: closers() });
    } else if (c === ",") cuts.push({ at: i, closers: closers() });
  }
  const whole = tryParse(text + (inString ? '"' : "") + closers());
  if (whole !== null) return whole;
  for (let k = cuts.length - 1; k >= 0 && k >= cuts.length - 40; k--) {
    const parsed = tryParse(text.slice(0, cuts[k].at) + cuts[k].closers);
    if (parsed !== null) return parsed;
  }
  return null;
}

/** JSON con claves ordenadas: los mismos datos dan siempre el mismo texto. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 1) + "\n";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) out[key] = sortKeys(source[key]);
    return out;
  }
  return value;
}
