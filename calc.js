// The calculator.
const MAX_EXPONENT = 1000;
const MAX_RESULT_BITS = 14000;

// A tiny recursive-descent parser. Input is never run as code: anything that
// is not a number, an operator or a parenthesis is rejected. Integers use
// BigInt so results stay exact; decimals use Number.

function tokenize(src) {
  const tokens = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|(\*\*|\/\/|[-+*/%^()]))/y;
  let pos = 0;
  while (pos < src.length) {
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(pos))) break;
      throw new Error(`unsupported input near "${src.slice(pos, pos + 10).trim()}"`);
    }
    pos = re.lastIndex;
    if (m[1] !== undefined) tokens.push({ t: 'num', v: /^\d+$/.test(m[1]) ? BigInt(m[1]) : parseFloat(m[1]) });
    else tokens.push({ t: 'op', v: m[2] === '^' ? '**' : m[2] });
  }
  return tokens;
}

const bothBig = (a, b) => typeof a === 'bigint' && typeof b === 'bigint';
const num = (x) => Number(x);
const bitLength = (n) => (n < 0n ? -n : n).toString(2).length;

function applyOp(op, a, b) {
  const zero = () => { throw new Error('division by zero'); };
  switch (op) {
    case '+': return bothBig(a, b) ? a + b : num(a) + num(b);
    case '-': return bothBig(a, b) ? a - b : num(a) - num(b);
    case '*': return bothBig(a, b) ? a * b : num(a) * num(b);
    case '/':
      if (num(b) === 0) zero();
      return bothBig(a, b) && a % b === 0n ? a / b : num(a) / num(b);
    case '//':
      if (num(b) === 0) zero();
      if (bothBig(a, b)) {
        let q = a / b;
        if (a % b !== 0n && (a < 0n) !== (b < 0n)) q -= 1n;
        return q;
      }
      return Math.floor(num(a) / num(b));
    case '%':
      if (num(b) === 0) zero();
      if (bothBig(a, b)) return ((a % b) + b) % b; // Python-style: sign follows the divisor
      return num(a) - num(b) * Math.floor(num(a) / num(b));
    case '**': {
      if (Math.abs(num(b)) > MAX_EXPONENT) throw new Error(`exponent too large (max ${MAX_EXPONENT})`);
      if (bothBig(a, b) && b >= 0n) {
        if (bitLength(a) * num(b) > MAX_RESULT_BITS) throw new Error('result too large');
        return a ** b;
      }
      const r = Math.pow(num(a), num(b));
      if (Number.isNaN(r)) throw new Error('result is not a real number');
      return r;
    }
    default: throw new Error('unsupported operator');
  }
}

export function safeEval(expr) {
  expr = String(expr).trim();
  if (!expr) throw new Error('nothing to calculate');
  if (expr.length > 200) throw new Error('expression too long');
  const tokens = tokenize(expr);
  let i = 0;
  const isOp = (...ops) => tokens[i] && tokens[i].t === 'op' && ops.includes(tokens[i].v);

  const parseExpr = () => {
    let left = parseTerm();
    while (isOp('+', '-')) left = applyOp(tokens[i++].v, left, parseTerm());
    return left;
  };
  const parseTerm = () => {
    let left = parseUnary();
    while (isOp('*', '/', '//', '%')) left = applyOp(tokens[i++].v, left, parseUnary());
    return left;
  };
  const parseUnary = () => { // unary binds looser than ** (so -2**2 = -4, like Python)
    if (isOp('+')) { i++; return parseUnary(); }
    if (isOp('-')) { i++; return -parseUnary(); }
    return parsePower();
  };
  const parsePower = () => {
    const base = parsePrimary();
    if (isOp('**')) { i++; return applyOp('**', base, parseUnary()); }
    return base;
  };
  const parsePrimary = () => {
    const tok = tokens[i++];
    if (!tok) throw new Error('unexpected end of expression');
    if (tok.t === 'num') return tok.v;
    if (tok.v === '(') {
      const v = parseExpr();
      if (!isOp(')')) throw new Error('missing )');
      i++;
      return v;
    }
    throw new Error(`unexpected "${tok.v}"`);
  };

  const result = parseExpr();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i].v}"`);
  if (typeof result === 'number' && !Number.isFinite(result)) throw new Error('result is too large');
  return result;
}

// Whole numbers without ".0"; decimals rounded to 12 significant digits.
export function formatNumber(v) {
  if (typeof v === 'bigint') return v.toString();
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v === 0 ? 0 : v);
  return String(Number(v.toPrecision(12)));
}
