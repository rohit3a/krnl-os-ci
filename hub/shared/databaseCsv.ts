import Papa from 'papaparse';
import { automatic, joinKnown, displayValue, parseCell, type CellValue, type Property, type Values } from './databases';

export function readCsv(text: string) {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const errors = parsed.errors.filter((error) => error.code !== 'UndetectableDelimiter');
  if (errors.length)
    throw new Error(`CSV${errors[0].row !== undefined ? ` row ${errors[0].row + 1}` : ''}: ${errors[0].message}`);
  // Exports escape a cell that starts like a formula with a leading apostrophe ('-5, '+91 …, '=SUM).
  // Reading takes it off again, so negative numbers and phone numbers come back as they were.
  const [head, ...records] = parsed.data.map((record) =>
    record.map((cell) => (/^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell)),
  );
  if (!head?.length || head.length > 100 || records.length > 50_000)
    throw new Error('Use a header, at most 100 columns and 50,000 rows.');
  const names = new Set<string>();
  const headers = head.map((v, i) => {
    const base = v.trim() || `Column ${i + 1}`;
    let name = base;
    let n = 2;
    while (names.has(name.toLowerCase())) name = `${base} (${n++})`;
    names.add(name.toLowerCase());
    return name;
  });
  if (records.some((r) => r.length > headers.length)) throw new Error('A row has more cells than the header.');
  return { headers, records };
}
/**
 * How a CSV or Sheets column is guessed as a Number. A Number keeps a value, not the text it was written
 * as, so a column is only guessed as Number when reading it as one loses nothing a person would miss.
 * Every value that is not empty must be, in order:
 * - an optional minus sign, then an optional ₹ or $ and at most one space;
 * - whole digits, plain (1200) or grouped with commas the Western (1,200,000) or the Indian (12,00,000)
 *   way, then an optional decimal part (.50), then an optional %.
 * So each of these stays text, as it would read wrongly as a number:
 * - a plus sign (+44 20 7946 0958 is a phone number);
 * - a leading zero before another digit (007 and 0123 are codes);
 * - spaces between digits (020 7946 0958);
 * - an exponent or a hex prefix (1e5, 0x1F);
 * - a comma that is not grouping (1,5 can mean one and a half);
 * - more than 15 significant digits, the most a Number holds exactly.
 * The column must also use one currency symbol at most, and % on every value or on none. An all-percent
 * column gets the percent format and a column with one currency the currency format, so 50% and $4.50
 * still read that way. Trailing zeros are not kept: 1200.50 is the number 1200.5.
 * Empty cells are left out of the guess. A column where any one value fails stays text.
 */
const NUMBER_CELL = /^-?(?:([₹$]) ?)?([1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})*,[0-9]{3}|0|[1-9][0-9]*)(\.[0-9]+)?(%)?$/;
function numberColumn(values: string[]): Property['settings'] | null {
  if (!values.length) return null;
  const currencies = new Set<string>();
  let percents = 0;
  for (const v of values) {
    const match = NUMBER_CELL.exec(v);
    if (!match) return null;
    const [, currency, whole, fraction = '', percent] = match;
    if (`${whole}${fraction}`.replace(/[,.]/g, '').replace(/^0+/, '').length > 15) return null;
    if (currency) currencies.add(currency);
    if (percent) percents++;
  }
  if (currencies.size > 1 || (percents && percents < values.length)) return null;
  if (percents) return { format: 'percent' };
  const [currency] = currencies as Set<'₹' | '$'>;
  return currency && values.every((v) => v.includes(currency)) ? { format: 'currency', currency } : {};
}
/**
 * A phone number: digits with an optional leading +, spaces, dashes or brackets, 7 to 15 digits in all,
 * and a + or a separator somewhere, so a plain run of digits is not taken for one. Dates are tried first.
 */
function phoneLike(v: string) {
  const digits = v.replace(/[^0-9]/g, '').length;
  return /^\+?[0-9(][0-9 ()-]*[0-9]$/.test(v) && /[+ ()-]/.test(v) && digits >= 7 && digits <= 15;
}
export function inferredProperty(name: string, cells: string[], id: string, title = false): Property {
  const values = cells.map((v) => v.trim()).filter(Boolean);
  const unique = [...new Set(values)];
  let type: Property['type'] = 'text';
  let settings: Property['settings'] | null = null;
  if (title) type = 'title';
  else if (values.length && values.every((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) type = 'email';
  else if (values.length && values.every((v) => /^(true|false|yes|no)$/i.test(v))) type = 'checkbox';
  else if ((settings = numberColumn(values))) type = 'number';
  else if (values.length && values.every((v) => /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(v) && Number.isFinite(Date.parse(v))))
    type = 'date';
  else if (values.length && values.every(phoneLike)) type = 'phone';
  else if (values.length && values.every((v) => /^https?:\/\//.test(v))) type = 'url';
  else if (unique.length <= 20 && values.length >= 5 && unique.length <= values.length / 2) type = 'select';
  if (type === 'number' && settings && Object.keys(settings).length) return { id, name, type, settings };
  return {
    id,
    name,
    type,
    ...(type === 'select'
      ? {
          settings: {
            options: unique.map((name, i) => ({
              id: `o${i}`,
              name,
              color: ['#3b82f6', '#22c55e', '#a855f7', '#f59e0b'][i % 4],
            })),
          },
        }
      : {}),
  };
}
export function csvValues(
  record: string[],
  mapping: (Property | null)[],
  members: { id: string; name?: string }[] = [],
): Values {
  const out: Values = {};
  for (const [i, property] of mapping.entries())
    if (property && !automatic(property.type)) {
      if (Object.prototype.hasOwnProperty.call(out, property.id)) throw new Error('Map each property to one column.');
      const value = parseCell(record[i] ?? '', property);
      // Exports write people by name. A name that matches no member is kept, and the write reports it.
      out[property.id] =
        property.type === 'person' && Array.isArray(value)
          ? value.filter((v) => v.trim()).map((v) => members.find((m) => m.id === v || (m.name?.trim() && m.name.toLowerCase() === v.toLowerCase()))?.id ?? v)
          : value;
    }
  return out;
}
export function csvOptions(property: Property, cells: string[]): Property {
  if (!['select', 'status', 'multi_select'].includes(property.type)) return { ...property, settings: undefined };
  const names = [
    ...new Set(
      cells
        // Options the property already has stay whole even when their names hold commas.
        .flatMap((v) =>
          property.type === 'multi_select'
            ? joinKnown(v.split(','), (name) => property.settings?.options?.some((o) => o.name === name) ?? false)
            : [v],
        )
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  if (names.length > 200) throw new Error('Use text for columns with more than 200 options.');
  return {
    ...property,
    settings: {
      options: names.map((name, i) => ({
        id: `o${i}`,
        name,
        color: '#3b82f6',
        ...(property.type === 'status' ? { group: 'todo' as const } : {}),
      })),
    },
  };
}

/** One exported CSV cell. People are written by name; relations are written by the caller, which has their titles. */
export function csvCell(value: CellValue | undefined, property: Property, members: { id: string; name: string }[]) {
  if (['person', 'created_by', 'edited_by'].includes(property.type))
    return (Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
      .map((id) => members.find((m) => m.id === id)?.name ?? id)
      .join(', ');
  return displayValue(value, property);
}
