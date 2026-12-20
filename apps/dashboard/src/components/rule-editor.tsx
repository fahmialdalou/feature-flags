import { useState } from 'react';
import type { AttributeClause, Clause, ClauseValue, Operator, Rule, SegmentSummary, Variation } from '../api';
import { ServeEditor } from './serve-editor';
import { Button, Input, Select } from './ui';

export const OPERATORS: Array<{ value: Operator; label: string }> = [
  { value: 'in', label: 'is one of' },
  { value: 'notIn', label: 'is not any of' },
  { value: 'contains', label: 'contains' },
  { value: 'startsWith', label: 'starts with' },
  { value: 'endsWith', label: 'ends with' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '≤' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '≥' },
];

const NUMERIC = new Set<Operator>(['lt', 'lte', 'gt', 'gte']);
const TEXT = new Set<Operator>(['contains', 'startsWith', 'endsWith']);

export type ValueType = 'text' | 'number' | 'boolean';

/** What an "is one of" list compares against: a context's `plan: 1` never equals the string "1". */
export function inferType(values: ClauseValue[]): ValueType {
  if (values.length > 0 && values.every((value) => typeof value === 'number')) return 'number';
  if (values.length > 0 && values.every((value) => typeof value === 'boolean')) return 'boolean';
  return 'text';
}

export function parseValues(text: string, op: Operator, type: ValueType = 'text'): ClauseValue[] {
  const effective: ValueType = NUMERIC.has(op) ? 'number' : TEXT.has(op) ? 'text' : type;
  const parts = text
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (effective === 'number') return parts.filter((value) => !Number.isNaN(Number(value))).map(Number);
  if (effective === 'boolean')
    return parts.filter((value) => value === 'true' || value === 'false').map((value) => value === 'true');
  return parts;
}

const formatValues = (values: ClauseValue[]) => values.map(String).join(', ');

export function ClauseEditor({
  clause,
  segments,
  onChange,
  onRemove,
  label,
  segmentsAllowed = true,
}: {
  clause: Clause;
  segments: SegmentSummary[];
  onChange: (clause: Clause) => void;
  onRemove: () => void;
  label: string;
  segmentsAllowed?: boolean;
}) {
  const isSegment = 'segment' in clause;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {segmentsAllowed && (
        <Select
          aria-label={`${label}: kind`}
          value={isSegment ? 'segment' : 'attribute'}
          onChange={(event) =>
            onChange(
              event.target.value === 'segment'
                ? { segment: segments[0]?.key ?? '' }
                : { attribute: 'key', op: 'in', values: [] },
            )
          }
        >
          <option value="attribute">Attribute</option>
          <option value="segment">Segment</option>
        </Select>
      )}
      {isSegment ? (
        <>
          <Select
            aria-label={`${label}: membership`}
            value={clause.negate ? 'not' : 'in'}
            onChange={(event) => onChange({ ...clause, negate: event.target.value === 'not' })}
          >
            <option value="in">is in</option>
            <option value="not">is not in</option>
          </Select>
          <Select
            aria-label={`${label}: segment`}
            value={clause.segment}
            onChange={(event) => onChange({ ...clause, segment: event.target.value })}
          >
            {segments.map((segment) => (
              <option key={segment.key} value={segment.key}>
                {segment.name}
              </option>
            ))}
          </Select>
        </>
      ) : (
        <AttributeClauseFields clause={clause} onChange={onChange} label={label} />
      )}
      <Button tone="danger" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`}>
        Remove
      </Button>
    </div>
  );
}

export function AttributeClauseFields({
  clause,
  onChange,
  label,
}: {
  clause: AttributeClause;
  onChange: (clause: AttributeClause) => void;
  label: string;
}) {
  // The text box keeps what is typed ("DE, " mid-word) while the clause holds the parsed list. When the clause
  // is replaced from outside (another condition was removed and this one moved up), the text follows it.
  const external = formatValues(clause.values);
  const [synced, setSynced] = useState(external);
  const [text, setText] = useState(external);
  const [type, setType] = useState<ValueType>(() => inferType(clause.values));
  if (external !== synced) {
    setSynced(external);
    if (external !== formatValues(parseValues(text, clause.op, type))) {
      setText(external);
      setType(inferType(clause.values));
    }
  }
  const typed = clause.op === 'in' || clause.op === 'notIn';

  return (
    <>
      <Input
        aria-label={`${label}: attribute`}
        value={clause.attribute}
        onChange={(event) => onChange({ ...clause, attribute: event.target.value })}
        className="border-line h-9 w-32 rounded-md border bg-white px-2 font-mono text-sm"
      />
      <Select
        aria-label={`${label}: operator`}
        value={clause.op}
        onChange={(event) => {
          const op = event.target.value as Operator;
          onChange({ ...clause, op, values: parseValues(text, op, type) });
        }}
      >
        {OPERATORS.map((operator) => (
          <option key={operator.value} value={operator.value}>
            {operator.label}
          </option>
        ))}
      </Select>
      {typed && (
        <Select
          aria-label={`${label}: value type`}
          value={type}
          onChange={(event) => {
            const next = event.target.value as ValueType;
            setType(next);
            onChange({ ...clause, values: parseValues(text, clause.op, next) });
          }}
        >
          <option value="text">text</option>
          <option value="number">number</option>
          <option value="boolean">true/false</option>
        </Select>
      )}
      <Input
        aria-label={`${label}: values, comma separated`}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange({ ...clause, values: parseValues(event.target.value, clause.op, type) });
        }}
        placeholder={
          type === 'boolean' && typed ? 'true' : type === 'number' || NUMERIC.has(clause.op) ? '100' : 'DE, AT, CH'
        }
      />
    </>
  );
}

export function RuleEditor({
  rule,
  index,
  count,
  variations,
  segments,
  disabled,
  onChange,
  onMove,
  onRemove,
}: {
  rule: Rule;
  index: number;
  count: number;
  variations: Variation[];
  segments: SegmentSummary[];
  disabled: boolean;
  onChange: (rule: Rule) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const title = `Rule ${String(index + 1)}`;
  return (
    <li className="border-line rounded-lg border bg-white p-4" aria-label={title}>
      <fieldset disabled={disabled} className="flex flex-col gap-4">
        <legend className="sr-only">{title}</legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium" aria-hidden="true">
            {title}
            {rule.description ? <span className="font-normal text-stone-600"> · {rule.description}</span> : null}
          </p>
          <div className="flex gap-1">
            <Button onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move ${title.toLowerCase()} up`}>
              ↑
            </Button>
            <Button
              onClick={() => onMove(1)}
              disabled={index === count - 1}
              aria-label={`Move ${title.toLowerCase()} down`}
            >
              ↓
            </Button>
            <Button tone="danger" onClick={onRemove}>
              Delete rule
            </Button>
          </div>
        </div>
        <Input
          aria-label={`${title}: description`}
          placeholder="Description (optional)"
          value={rule.description ?? ''}
          onChange={(event) => {
            const { description: _previous, ...rest } = rule;
            onChange(event.target.value ? { ...rest, description: event.target.value } : rest);
          }}
        />
        <div className="flex flex-col gap-2">
          <p className="text-sm text-stone-600">If all of these match:</p>
          {rule.clauses.map((clause, clauseIndex) => (
            <ClauseEditor
              key={clauseIndex}
              label={`${title}, condition ${String(clauseIndex + 1)}`}
              clause={clause}
              segments={segments}
              onChange={(next) =>
                onChange({
                  ...rule,
                  clauses: rule.clauses.map((other, otherIndex) => (otherIndex === clauseIndex ? next : other)),
                })
              }
              onRemove={() =>
                onChange({ ...rule, clauses: rule.clauses.filter((_, otherIndex) => otherIndex !== clauseIndex) })
              }
            />
          ))}
          <div>
            <Button
              onClick={() =>
                onChange({ ...rule, clauses: [...rule.clauses, { attribute: 'key', op: 'in', values: [] }] })
              }
            >
              Add condition
            </Button>
          </div>
        </div>
        <ServeEditor
          label={`${title}: serve`}
          serve={rule.serve}
          variations={variations}
          disabled={disabled}
          onChange={(serve) => onChange({ ...rule, serve })}
        />
      </fieldset>
    </li>
  );
}
