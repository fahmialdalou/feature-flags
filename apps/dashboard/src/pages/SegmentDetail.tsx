import { useState } from 'react';
import { api, describeError, text, type AttributeClause, type Segment } from '../api';
import { AttributeClauseFields } from '../components/rule-editor';
import { Alert, Button, Field, Loading, PageHeader } from '../components/ui';
import { useCan } from '../session';
import { useResource } from '../use-resource';

const toList = (text: string) =>
  text
    .split(/[,\n]/)
    .map((value) => value.trim())
    .filter(Boolean);

export function SegmentDetailPage({ segmentKey }: { segmentKey: string }) {
  const can = useCan();
  const segment = useResource<Segment>(`/api/segments/${segmentKey}`);
  const [rules, setRules] = useState<Array<{ clauses: AttributeClause[] }> | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  if (segment.error) return <Alert>{segment.error.message}</Alert>;
  if (!segment.data) return <Loading />;
  const data = segment.data;
  const currentRules = rules ?? data.rules;

  async function save(form: FormData) {
    try {
      await api(`/api/segments/${segmentKey}`, {
        method: 'PATCH',
        body: {
          version: data.version,
          included: toList(text(form, 'included')),
          excluded: toList(text(form, 'excluded')),
          rules: currentRules,
        },
      });
      setRules(null);
      await segment.reload();
      setMessage({ tone: 'success', text: 'Saved. Every environment that uses this segment is affected.' });
    } catch (caught) {
      setMessage({ tone: 'error', text: describeError(caught, 'Could not save') });
    }
  }

  return (
    <>
      <PageHeader title={data.name} description={data.description || undefined} />
      <form key={data.version} action={(form) => void save(form)} className="flex max-w-3xl flex-col gap-6">
        <fieldset disabled={!can.edit} className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Always included (context keys)" hint="Comma or line separated.">
              {(id, hint) => (
                <textarea
                  id={id}
                  name="included"
                  aria-describedby={hint}
                  rows={5}
                  defaultValue={data.included.join('\n')}
                  className="border-line rounded-md border p-2 font-mono text-sm"
                />
              )}
            </Field>
            <Field label="Always excluded (context keys)" hint="Exclusion wins over everything else.">
              {(id, hint) => (
                <textarea
                  id={id}
                  name="excluded"
                  aria-describedby={hint}
                  rows={5}
                  defaultValue={data.excluded.join('\n')}
                  className="border-line rounded-md border p-2 font-mono text-sm"
                />
              )}
            </Field>
          </div>
          <section aria-labelledby="segment-rules" className="flex flex-col gap-3">
            <h2 id="segment-rules" className="font-semibold">
              Rules <span className="font-normal text-stone-600">— a context matching any rule is in the segment</span>
            </h2>
            {currentRules.map((rule, ruleIndex) => (
              <div key={ruleIndex} className="border-line flex flex-col gap-2 rounded-lg border bg-white p-4">
                {rule.clauses.map((clause, clauseIndex) => (
                  <div key={clauseIndex} className="flex flex-wrap items-center gap-2">
                    <AttributeClauseFields
                      label={`Rule ${String(ruleIndex + 1)}, condition ${String(clauseIndex + 1)}`}
                      clause={clause}
                      onChange={(next) =>
                        setRules(
                          currentRules.map((other, otherIndex) =>
                            otherIndex === ruleIndex
                              ? { clauses: other.clauses.map((c, index) => (index === clauseIndex ? next : c)) }
                              : other,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
                <div>
                  <Button
                    tone="danger"
                    onClick={() => setRules(currentRules.filter((_, index) => index !== ruleIndex))}
                  >
                    Delete rule {ruleIndex + 1}
                  </Button>
                </div>
              </div>
            ))}
            <div>
              <Button
                onClick={() =>
                  setRules([...currentRules, { clauses: [{ attribute: 'email', op: 'endsWith', values: [] }] }])
                }
              >
                Add rule
              </Button>
            </div>
          </section>
          {can.edit && (
            <div>
              <Button type="submit" tone="primary">
                Save segment
              </Button>
            </div>
          )}
        </fieldset>
        <div role="status">
          {message && (
            <Alert tone={message.tone} inLiveRegion>
              {message.text}
            </Alert>
          )}
        </div>
      </form>
    </>
  );
}
