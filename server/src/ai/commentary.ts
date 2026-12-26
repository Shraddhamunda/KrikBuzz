/**
 * AI commentary, built for a match that never stops on a quota that does.
 *
 * A ball every 2.2 seconds is about 39,000 lines a day, far beyond a free AI plan. So:
 *   1. The AI writes a library of lines for each kind of ball, with blanks for names.
 *      It is saved in the database, so this costs a few requests once, not one per ball.
 *   2. Each ball takes a line that matches what happened, instantly. The feed never waits.
 *   3. When fans are watching and quota allows, wickets also get a line written fresh from
 *      that ball's data, which replaces the first one when it arrives.
 * With no AI at all, a plain description is used.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import { describe } from '../engine/describe.js';
import type { BallMessage, ScoredBall } from '../engine/types.js';
import type { AiClient } from './client.js';

type Blank = 'batter' | 'bowler' | 'fielder';
interface Kind {
  means: string;
  /** The line must use at least one of these, and no others. */
  blanks: Blank[];
  /** How many lines to collect. Common balls need more, so they do not sound repetitive. */
  wanted: number;
  /** Number words that are true for every ball of this kind. */
  allowed?: string[];
}

const BOTH: Blank[] = ['batter', 'bowler'];
const ALL: Blank[] = ['batter', 'bowler', 'fielder'];
export const KINDS: Record<string, Kind> = {
  dot: { means: 'no run is scored', blanks: BOTH, wanted: 36 },
  one: { means: 'the batter takes a single', blanks: BOTH, wanted: 36, allowed: ['one', 'single'] },
  two: { means: 'the batters run two', blanks: BOTH, wanted: 12, allowed: ['two', 'couple', 'pair', 'second'] },
  three: { means: 'the batters run three', blanks: BOTH, wanted: 12, allowed: ['three', 'third'] },
  four: { means: 'the batter hits a four', blanks: BOTH, wanted: 24, allowed: ['four'] },
  six: { means: 'the batter hits a six', blanks: BOTH, wanted: 24, allowed: ['six'] },
  wide: { means: 'the bowler bowls a wide', blanks: ['bowler'], wanted: 12 },
  noball: { means: 'the bowler bowls a no-ball, so the next ball is a free hit', blanks: ['bowler'], wanted: 12 },
  bye: { means: 'byes are run: the ball beat the batter and the keeper', blanks: BOTH, wanted: 12 },
  legbye: { means: 'leg byes are run off the pads', blanks: BOTH, wanted: 12 },
  bowled: { means: 'the batter is out, bowled', blanks: BOTH, wanted: 12 },
  lbw: { means: 'the batter is out, lbw', blanks: BOTH, wanted: 12 },
  caught: { means: 'the batter is out, caught by the fielder', blanks: ALL, wanted: 12 },
  caughtbowled: { means: 'the batter is out, caught and bowled by the bowler', blanks: BOTH, wanted: 12 },
  runout: { means: 'the batter is out, run out by the fielder', blanks: ['batter', 'fielder'], wanted: 12 },
};

export function kindOf(ball: ScoredBall): string {
  if (ball.wicket) {
    if (ball.wicket.kind === 'caught') return ball.wicket.fielder === ball.bowler ? 'caughtbowled' : 'caught';
    return ball.wicket.kind === 'run out' ? 'runout' : ball.wicket.kind;
  }
  if (ball.extraType) return ball.extraType;
  return ['dot', 'one', 'two', 'three', 'four', 'five', 'six'][ball.runs.bat]!;
}

// --- Guardrails: what a line may not say, because the ball data cannot back it up ---

const NUMBER_WORDS = 'one two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty sixty seventy eighty ninety hundred single couple pair double triple dozen first second third half century'.split(' ');
/** Shots, deliveries, field positions, history and atmosphere are not in the ball data. */
const UNKNOWABLE =
  /\b(cover|covers|point|mid|midwicket|slip|slips|gully|long|fine|square|third|leg-side|off-side|offside|onside|keeper|drive[sn]?|drove|driving|pull(s|ed)?|cuts?|sweeps?|swept|hook(s|ed)?|flick(s|ed)?|glance[sd]?|yorker|bouncer|full-toss|googly|doosra|spin(s|ner)?|pace|seam(er)?|swing(s|ing)?|kmph|kph|metres?|meters?|crowd|stadium|debut|record|milestone|partnership|maiden|hat-trick|again|another|consecutive|back-to-back|powerplay|death|chase|target|captain|umpire|review)\b/i;

function hasUnbackedClaim(text: string, allowedWords: string[] = []): boolean {
  if (UNKNOWABLE.test(text)) return true;
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.some((word) => NUMBER_WORDS.includes(word) && !allowedWords.includes(word));
}

/** Words a sentence may open with. Anything else with a capital could be a name we did not supply. */
const OPENERS = new Set(
  `a all an and at away back bang beaten beautiful big boom bowled brilliant brisk but calm careful caught clean clever cool crunch dead direct disaster dot down driven easy
  excellent extra fine for free from full gone good got great hard he here high his huge in into it its just keeping kept leg lovely massive maximum misses neat nice no not nothing
  nudged off oh on out over patient perfect picked played quick quiet quietly run running safe safely sharp simple single six four smart smooth so solid sprayed steady straight
  strong struck superb swift taken tapped that the there they this tidy tight to too turned two three under up watchful well what when wide wild with worked wow`.split(/\s+/),
);
function namesSomeone(text: string): boolean {
  return (text.match(/\b[A-Z][A-Za-z']*/g) ?? []).some((word) => word !== 'I' && !OPENERS.has(word.toLowerCase().replace(/'s$/, '')) && !/(ing|ed|ly)$/.test(word))
    || /[^.!?\s]["')]*\s+["'(]*[A-Z]/.test(text.replace(/\bI\b/g, ''));
}

export function isSafeTemplate(kindName: string, text: string): boolean {
  const kind = KINDS[kindName];
  if (!kind || text.length < 8 || text.length > 120 || /[\n\d<>]/.test(text)) return false;
  const used = [...text.matchAll(/\{([^}]*)\}/g)].map((match) => match[1] as Blank);
  if (used.length === 0 || used.some((blank) => !kind.blanks.includes(blank))) return false;
  const words = text.replace(/\{[^}]*\}/g, 'x');
  if (/[{}]/.test(words)) return false;
  const allowed = kindName === 'bye' || kindName === 'legbye' ? /\bkeeper\b/gi : /$^/g;
  return !hasUnbackedClaim(words.replace(allowed, ''), kind.allowed) && !namesSomeone(words);
}

/** Checks a fresh line: every number and name in it must be in the facts we sent. */
export function isSafeLine(text: string, facts: Record<string, string | number>): boolean {
  if (text.length < 8 || text.length > 160 || /[\n<>{}]/.test(text)) return false;
  const known = Object.values(facts).join(' ');
  const numbers = new Set(known.match(/\d+/g) ?? []);
  if ((text.match(/\d+/g) ?? []).some((n) => !numbers.has(n))) return false;
  let rest = text;
  for (const name of known.match(/[A-Z][a-z]+/g) ?? []) rest = rest.replaceAll(name, 'x');
  return !hasUnbackedClaim(rest) && !namesSomeone(rest);
}

// --- Writing ---

const STYLE = `You write one-line cricket commentary: lively, plain English, under 90 characters.
Only say what you are told happened. Never mention numbers, scores, shot types, delivery types, field positions, the crowd, history or anything else you were not told.`;

const libraryReply = z.object({ groups: z.array(z.object({ kind: z.string(), lines: z.array(z.string()) })) });
const lineReply = z.object({ line: z.string() });

export interface Commentary {
  commentary: string;
  commentarySource: 'ai' | 'template';
}

export class Commentator {
  private readonly library = new Map<string, string[]>();
  private readonly recent = new Map<string, string[]>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Db,
    private readonly ai: AiClient,
    private readonly model: string,
  ) {}

  get lineCount(): number {
    return [...this.library.values()].reduce((sum, lines) => sum + lines.length, 0);
  }

  async load(): Promise<void> {
    const rows = await this.db.query<{ kind: string; text: string }>('SELECT kind, text FROM commentary_lines');
    for (const { kind, text } of rows) if (isSafeTemplate(kind, text)) this.remember(kind, text);
  }

  /** Instant: only looks in memory. */
  lineFor(ball: ScoredBall): Commentary {
    const kind = kindOf(ball);
    const lines = this.library.get(kind) ?? [];
    if (lines.length === 0) return { commentary: describe(ball), commentarySource: 'template' };

    const used = this.recent.get(kind) ?? [];
    const fresh = lines.filter((line) => !used.includes(line));
    const line = fresh[Math.floor(Math.random() * fresh.length)] ?? lines[0]!;
    this.recent.set(kind, [...used, line].slice(-Math.floor(lines.length / 2)));

    const names: Record<Blank, string> = { batter: ball.batter, bowler: ball.bowler, fielder: ball.wicket?.fielder ?? '' };
    return { commentary: line.replace(/\{(batter|bowler|fielder)\}/g, (_, blank: Blank) => names[blank]), commentarySource: 'ai' };
  }

  /** Fills the library in the background, a few kinds at a time, until every kind has enough. */
  startGrowing(gapMs = 15_000, retryMs = 10 * 60_000): void {
    if (!this.ai.enabled) return;
    const step = async () => {
      let wait = gapMs;
      try {
        if (!(await this.grow())) return; // complete
      } catch (error) {
        console.warn('Commentary library paused:', (error as Error).message);
        wait = retryMs;
      }
      this.timer = setTimeout(step, wait);
      this.timer.unref();
    };
    void step();
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  /** One request. Returns false when nothing is missing. */
  async grow(): Promise<boolean> {
    const missing = Object.entries(KINDS)
      .map(([name, kind]) => ({ name, kind, share: (this.library.get(name)?.length ?? 0) / kind.wanted }))
      .filter(({ share }) => share < 1)
      .sort((a, b) => a.share - b.share)
      .slice(0, 3);
    if (missing.length === 0) return false;

    const { groups } = await this.ai.json({
      model: this.model,
      system: `${STYLE}
Each line is a template. Use blanks exactly as written, such as {batter}, instead of names. Every line needs at least one blank. Make the lines clearly different from each other.`,
      user: JSON.stringify(missing.map(({ name, kind }) => ({ kind: name, whatHappened: kind.means, blanksYouMayUse: kind.blanks.map((b) => `{${b}}`), linesToWrite: 14 }))),
      schema: libraryReply,
      jsonSchema: {
        type: 'object',
        properties: {
          groups: {
            type: 'array',
            items: {
              type: 'object',
              properties: { kind: { type: 'string', enum: missing.map((m) => m.name) }, lines: { type: 'array', items: { type: 'string' } } },
              required: ['kind', 'lines'],
              additionalProperties: false,
            },
          },
        },
        required: ['groups'],
        additionalProperties: false,
      },
      maxTokens: 4000,
      timeoutMs: 60_000,
    });

    let added = 0;
    for (const { kind, lines } of groups) {
      for (const text of lines.map((line) => line.trim())) {
        if (!isSafeTemplate(kind, text) || this.library.get(kind)?.includes(text)) continue;
        await this.db.query('INSERT INTO commentary_lines (kind, text) VALUES ($1, $2) ON CONFLICT DO NOTHING', [kind, text]);
        this.remember(kind, text);
        added += 1;
      }
    }
    if (added === 0) throw new Error('none of the new lines passed the checks');
    return true;
  }

  /** A line written for this exact wicket, or null if the AI is busy or its line is not safe. */
  async writeFresh(ball: BallMessage): Promise<string | null> {
    if (!ball.wicket || !this.ai.canSpend(this.model, 0.4)) return null;
    const facts: Record<string, string | number> = {
      whatHappened: describe(ball),
      bowler: ball.bowler,
      teamScore: `${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs} overs`,
      battingTeam: ball.battingTeam,
    };
    try {
      const { line } = await this.ai.json({
        model: this.model,
        system: `${STYLE.replace('Never mention numbers, scores,', 'You may mention the score exactly as given. Never mention other numbers,')} Write figures as digits.`,
        user: JSON.stringify(facts),
        schema: lineReply,
        jsonSchema: { type: 'object', properties: { line: { type: 'string' } }, required: ['line'], additionalProperties: false },
        maxTokens: 500,
        timeoutMs: 8000,
      });
      return isSafeLine(line.trim(), facts) ? line.trim() : null;
    } catch (error) {
      console.warn('Fresh commentary skipped:', (error as Error).message);
      return null;
    }
  }

  private remember(kind: string, text: string): void {
    this.library.set(kind, [...(this.library.get(kind) ?? []), text]);
  }
}
