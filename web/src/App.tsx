import { useEffect, useMemo, useState } from 'react';
import { Ask } from './Ask';
import { describe, groupOvers } from './balls';
import { Chat } from './Chat';
import { Feed } from './Feed';
import { Predict } from './Predict';
import { Scoreboard } from './Scoreboard';
import { Scorecard } from './Scorecard';
import { useSession } from './session';
import { useMatch } from './useMatch';

const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const CONNECTION = { connecting: 'Connecting', live: 'Live', offline: 'Reconnecting' };
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function App() {
  const match = useMatch();
  const { session, openLogin, logOut } = useSession();
  const [tab, setTab] = useState<Tab>('live');
  const [view, setView] = useState<'balls' | 'card'>('balls');
  const overs = useMemo(() => groupOvers(match.balls), [match.balls]);
  const last = match.balls.at(-1);

  // Screen readers hear the big moments and each over's total, not every single ball.
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (!last) return;
    const { score } = last;
    if (last.result) setAnnouncement(last.result);
    else if (last.wicket) setAnnouncement(`${describe(last)} ${score.runs} for ${score.wickets}.`);
    else if (last.overComplete) setAnnouncement(`End of over ${last.over}. ${last.battingTeam} ${score.runs} for ${score.wickets}.`);
  }, [last]);

  return (
    <div className="app" data-tab={tab}>
      <header className="top">
        <h1>Krikbuzz Live</h1>
        <span className={`connection ${match.connection}`} role="status">{CONNECTION[match.connection]}</span>
        {session ? (
          <button className="text" onClick={logOut}>Log out <span className="sr-only">{session.user.name}</span></button>
        ) : (
          <button className="text" onClick={openLogin}>Log in</button>
        )}
      </header>
      <Scoreboard ball={last} over={overs.at(-1)} />
      {last && match.connection !== 'live' && (
        <p className="stale">Not connected. This is the score from {clock.format(new Date(last.createdAt))}.</p>
      )}
      <main>
        <section id="live" className="panel" aria-label="Live match">
          {last && (
            <div className="switch wide" role="group" aria-label="View">
              <button aria-pressed={view === 'balls'} onClick={() => setView('balls')}>Ball by ball</button>
              <button aria-pressed={view === 'card'} onClick={() => setView('card')}>Scorecard</button>
            </div>
          )}
          {last && view === 'card' ? <Scorecard balls={match.balls} /> : <Feed overs={overs} error={match.error} />}
        </section>
        <section id="predict" className="panel" aria-label="Predictions"><Predict match={match} overs={overs} /></section>
        <section id="chat" className="panel" aria-label="Chat"><Chat messages={match.chat} visible={tab === 'chat'} /></section>
        <section id="ask" className="panel" aria-label="Ask the match"><Ask /></section>
      </main>
      <nav aria-label="Sections">
        {TABS.map(({ id, label }) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      <p className="sr-only" aria-live="polite">{announcement}</p>
    </div>
  );
}
