import { useState, type FormEvent } from 'react';
import { api, MATCH_ID } from './api';

const IDEAS = ['Who is the top scorer?', 'What is needed to win?', 'Who got out last?', 'Which over had the most runs?'];

interface Answer {
  id: number;
  question: string;
  answer: string;
}

export function Ask() {
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  async function ask(text: string) {
    if (!text.trim() || asking) return;
    setAsking(true);
    setError('');
    try {
      const { answer } = await api<{ answer: string }>(`/matches/${MATCH_ID}/ask`, { body: { question: text } });
      setAnswers((all) => [{ id: Date.now(), question: text.trim(), answer }, ...all].slice(0, 20));
      setQuestion('');
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="ask">
      <h2>Ask the match</h2>
      <p className="rules">Answers come only from this match's scorecard and balls.</p>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(question); }}>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="compose">
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={300}
            placeholder="Ask about a player, over or score"
            aria-label="Your question"
            autoComplete="off"
            enterKeyHint="go"
          />
          <button className="primary" disabled={!question.trim() || asking}>{asking ? 'Asking' : 'Ask'}</button>
        </div>
      </form>
      <dl className="answers" aria-live="polite">
        {answers.map(({ id, question: asked, answer }) => (
          <div key={id}>
            <dt>{asked}</dt>
            <dd>{answer}</dd>
          </div>
        ))}
      </dl>
      <div className="ideas" role="group" aria-label="Example questions">
        {IDEAS.map((idea) => <button key={idea} disabled={asking} onClick={() => void ask(idea)}>{idea}</button>)}
      </div>
    </div>
  );
}
