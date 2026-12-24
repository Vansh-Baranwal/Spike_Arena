/** What happened in a run, in order. The arena screen plays these, live or as a replay. */
export type ArenaEvent = { at: string; decision: string } & (
  | { type: 'decision_started'; contenders: number }
  | { type: 'rules_locked'; sha: string }
  | { type: 'build_started'; contender: string; attempt: number }
  | { type: 'build_ended'; contender: string; attempt: number; seconds: number; model: string }
  | { type: 'check'; contender: string; attempt: number; name: string; ok: boolean }
  | { type: 'gate'; contender: string; ok: boolean; issues: number; pullRequest: string }
  | { type: 'attempt_failed'; contender: string; attempt: number; reason: string }
  | { type: 'out'; contender: string; tested: boolean; reason: string }
  | { type: 'bench'; contender: string; scenario: string; batch: number }
  | { type: 'race_ended'; scenario: string }
  | { type: 'verdict'; kind: string; pick?: string }
  | { type: 'resumed'; restart: number }
);

type Fields = Record<string, string>;

const LINE = /^(\S+)\s+(\S+)\s+(.*)$/;

function fieldsOf(message: string): Fields {
  const out: Fields = {};
  // the first value wins: free text after the fields may contain its own "x=y"
  for (const [, key, value] of message.matchAll(/(?:^|\s)([a-z-]+)=(\S+)/g)) if (key && value && !(key in out)) out[key] = value;
  return out;
}

const int = (text: string | undefined): number => Number.parseInt(text ?? '0', 10) || 0;

function secondsOf(duration: string | undefined): number {
  const m = /^(\d+)m(\d+)s$/.exec(duration ?? '');
  return m ? int(m[1]) * 60 + int(m[2]) : 0;
}

type Parser = (f: Fields, message: string, base: { at: string; decision: string }) => ArenaEvent | undefined;

const contenderEvent: Parser = (f, message, base) => {
  const contender = f.contender ?? '';
  const out = /\b(DISQUALIFIED|NOT_TESTED) (.*)$/.exec(message);
  if (out) return { ...base, type: 'out', contender, tested: out[1] === 'DISQUALIFIED', reason: out[2] ?? '' };
  const failed = /\b(?:BUILD|CONTRACT|GATE)_FAILED (.*)$/.exec(message);
  if (failed) return { ...base, type: 'attempt_failed', contender, attempt: int(f.attempt), reason: failed[1] ?? '' };
  return undefined;
};

const judgeEvent: Parser = (f, _message, base) => {
  if (f.verdict) {
    const pick = f.winner ?? f.candidate;
    return { ...base, type: 'verdict', kind: f.verdict, ...(pick ? { pick } : {}) };
  }
  return f.scenario ? { ...base, type: 'race_ended', scenario: f.scenario } : undefined;
};

const PARSERS: Record<string, Parser> = {
  arena: (f, message, base) => {
    if (message.startsWith('DECISION_START')) return { ...base, type: 'decision_started', contenders: int(f.contenders) };
    return message.startsWith('RESUMED') ? { ...base, type: 'resumed', restart: int(f.restart) } : undefined;
  },
  referee: (f, _message, base) => (f.sha ? { ...base, type: 'rules_locked', sha: f.sha } : undefined),
  tirion: (f, message, base) => {
    const who = { ...base, contender: f.contender ?? '', attempt: int(f.attempt) };
    if (message.endsWith('BUILD_START')) return { ...who, type: 'build_started' };
    return f.duration ? { ...who, type: 'build_ended', seconds: secondsOf(f.duration), model: f.model ?? '' } : undefined;
  },
  check: (f, _message, base) => ({ ...base, type: 'check', contender: f.contender ?? '', attempt: int(f.attempt), name: f.name ?? '', ok: f.ok === 'true' }),
  sonar: (f, _message, base) => ({ ...base, type: 'gate', contender: f.contender ?? '', ok: f.gate === 'OK', issues: int(f.issues), pullRequest: (f.pr ?? '').replace('#', '') }),
  contender: contenderEvent,
  // a failed batch has no "runs"
  bench: (f, _message, base) => (f.runs ? { ...base, type: 'bench', contender: f.contender ?? '', scenario: f.scenario ?? '', batch: int(f.batch) } : undefined),
  judge: judgeEvent,
};

/** Reads one run-log line. Lines the arena does not show give undefined. */
export function eventFromLine(line: string): ArenaEvent | undefined {
  const [, at, component, message] = LINE.exec(line.trim()) ?? [];
  if (!at || !component || !message) return undefined;
  const parse = Object.hasOwn(PARSERS, component) ? PARSERS[component] : undefined;
  const fields = fieldsOf(message);
  if (!parse || !fields.decision) return undefined;
  return parse(fields, message, { at, decision: fields.decision });
}

export function eventsFromLog(log: string): ArenaEvent[] {
  return log.split(/\r?\n/).flatMap((line) => eventFromLine(line) ?? []);
}
