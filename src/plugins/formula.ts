import jsep from 'jsep';
import type { PluginRecord } from './records';

// Field expressions are synced workspace data. Interpret a small set of operations.
// Never resolve an arbitrary property, return a callable or evaluate source as JavaScript.
const maths = new Map<string, (...args: number[]) => number>([
  ['abs', Math.abs], ['ceil', Math.ceil], ['floor', Math.floor], ['round', Math.round],
  ['min', Math.min], ['max', Math.max], ['sqrt', Math.sqrt], ['pow', Math.pow], ['trunc', Math.trunc],
]);

type Value = string | number | boolean | Date | null;
type Formula = (record: PluginRecord) => Value;

export function compileFormula(source: string): Formula {
  if (typeof source !== 'string' || source.length > 4096) throw Error('Invalid formula');
  const root = jsep(source);
  return record => {
    function read(node: jsep.Expression): Value {
      const n = node as jsep.CoreExpression;
      switch (n.type) {
        case 'Literal':
          if (n.value === null || typeof n.value !== 'object') return n.value;
          break;
        case 'CallExpression': {
          const target = n.callee as jsep.MemberExpression;
          if (target.type !== 'MemberExpression' || target.computed || target.object.type !== 'Identifier' || target.property.type !== 'Identifier') break;
          const method = String(target.property.name);
          if (target.object.name === 'Math') {
            const fn = maths.get(method);
            if (fn) return fn(...n.arguments.map(arg => Number(read(arg))));
          }
          if (target.object.name === 'record' && n.arguments.length === 1) {
            const label = read(n.arguments[0]);
            if (typeof label !== 'string') break;
            switch (method) {
              case 'number': return record.number(label);
              case 'text': return record.text(label);
              case 'date': return record.date(label);
              case 'choice': return record.choice(label);
            }
          }
          break;
        }
        case 'ConditionalExpression': return read(n.test) ? read(n.consequent) : read(n.alternate);
        case 'UnaryExpression': {
          const v = read(n.argument);
          if (n.operator === '!') return !v;
          if (n.operator === '-') return -Number(v);
          if (n.operator === '+') return Number(v);
          break;
        }
        case 'BinaryExpression': {
          const a = read(n.left);
          if (n.operator === '&&') return a && read(n.right);
          if (n.operator === '||') return a || read(n.right);
          if (n.operator === '??') return a ?? read(n.right);
          const b = read(n.right);
          switch (n.operator) {
            case '+': return typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : Number(a) + Number(b);
            case '-': return Number(a) - Number(b);
            case '*': return Number(a) * Number(b);
            case '/': return Number(a) / Number(b);
            case '%': return Number(a) % Number(b);
            case '**': return Number(a) ** Number(b);
            case '===': return a === b;
            case '!==': return a !== b;
            case '==': return a == b;
            case '!=': return a != b;
            case '<': return (a ?? 0) < (b ?? 0);
            case '>': return (a ?? 0) > (b ?? 0);
            case '<=': return (a ?? 0) <= (b ?? 0);
            case '>=': return (a ?? 0) >= (b ?? 0);
          }
        }
      }
      throw Error('Unsupported formula');
    }
    return read(root);
  };
}
