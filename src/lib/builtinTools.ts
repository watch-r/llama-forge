import { ApiToolDef } from "./chatStream";

export type BuiltinToolDef = ApiToolDef & {
  id: string;
  label: string;
  summary: string;
};

export const BUILTIN_TOOLS: BuiltinToolDef[] = [
  {
    id: "builtin__current_datetime",
    label: "Current date and time",
    summary: "Returns the local date, time, timezone, and ISO timestamp.",
    type: "function",
    function: {
      name: "builtin__current_datetime",
      description:
        "Get the user's current local date, time, timezone, and ISO-8601 timestamp.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    id: "builtin__calculate_math",
    label: "Calculator",
    summary: "Safely evaluates basic arithmetic expressions (+, -, *, /, %, ^, parens).",
    type: "function",
    function: {
      name: "builtin__calculate_math",
      description:
        "Safely evaluate a basic arithmetic expression containing numbers and operators (+, -, *, /, %, ^, parentheses).",
      parameters: {
        type: "object",
        properties: {
          expression: {
            type: "string",
            description: "The math expression to evaluate, e.g. '(12.5 * 4) + 7'.",
          },
        },
        required: ["expression"],
        additionalProperties: false,
      },
    },
  },
];

export function isBuiltinToolName(name: string): boolean {
  return name.startsWith("builtin__");
}

function safeEvalArithmetic(expr: string): number {
  const cleaned = expr.replace(/\s+/g, "").replace(/\^/g, "**");
  if (!cleaned) {
    throw new Error("Empty expression");
  }
  if (!/^[0-9+\-*/%().]+$/.test(cleaned)) {
    throw new Error(
      "Expression contains unsupported characters. Use only digits, decimals, parentheses, and + - * / % ^.",
    );
  }

  let pos = 0;

  const peek = () => cleaned[pos];
  const consume = () => cleaned[pos++];

  const parseNumber = (): number => {
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    if (start === pos) throw new Error(`Expected number at position ${pos}`);
    const val = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(val)) throw new Error("Invalid number");
    return val;
  };

  const parsePrimary = (): number => {
    if (peek() === "(") {
      consume();
      const val = parseExpr();
      if (consume() !== ")") throw new Error("Missing closing parenthesis");
      return val;
    }
    if (peek() === "+") {
      consume();
      return parsePrimary();
    }
    if (peek() === "-") {
      consume();
      return -parsePrimary();
    }
    return parseNumber();
  };

  const parsePower = (): number => {
    let base = parsePrimary();
    if (cleaned.slice(pos, pos + 2) === "**") {
      pos += 2;
      base = Math.pow(base, parsePower());
    }
    return base;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (pos < cleaned.length) {
      const op = peek();
      if (op === "*" && cleaned[pos + 1] !== "*") {
        consume();
        left *= parsePower();
      } else if (op === "/") {
        consume();
        const right = parsePower();
        if (right === 0) throw new Error("Division by zero");
        left /= right;
      } else if (op === "%") {
        consume();
        const right = parsePower();
        if (right === 0) throw new Error("Modulo by zero");
        left %= right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseExpr = (): number => {
    let left = parseTerm();
    while (pos < cleaned.length) {
      const op = peek();
      if (op === "+") {
        consume();
        left += parseTerm();
      } else if (op === "-") {
        consume();
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  };

  const result = parseExpr();
  if (pos !== cleaned.length) {
    throw new Error(`Unexpected token at position ${pos}`);
  }
  if (!Number.isFinite(result)) {
    throw new Error("Result is not finite");
  }
  return result;
}

export function executeBuiltinTool(
  name: string,
  argumentsJson: string,
): string {
  if (name === "builtin__current_datetime") {
    const now = new Date();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return JSON.stringify(
      {
        iso: now.toISOString(),
        local: now.toLocaleString(),
        timezone: tz,
      },
      null,
      2,
    );
  }

  if (name === "builtin__calculate_math") {
    let parsed: { expression?: unknown } = {};
    try {
      parsed = JSON.parse(argumentsJson || "{}") as { expression?: unknown };
    } catch {
      throw new Error("Invalid JSON arguments for calculate_math");
    }
    const expr = String(parsed.expression ?? "").trim();
    const result = safeEvalArithmetic(expr);
    return JSON.stringify({ expression: expr, result }, null, 2);
  }

  throw new Error(`Unknown built-in tool: ${name}`);
}
