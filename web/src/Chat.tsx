import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, MATCH_ID, type ChatMessage } from './api';
import { useSession } from './session';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function Chat({ messages, visible }: { messages: ChatMessage[] | null; visible: boolean }) {
  const { session, withLogin } = useSession();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const input = useRef<HTMLInputElement>(null);

  // Follow new messages, unless the fan has scrolled up to read.
  useLayoutEffect(() => {
    if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, visible]);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(''), 6000);
    return () => clearTimeout(timer);
  }, [error]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      atBottom.current = true;
      const sent = await withLogin(({ token }) => api(`/matches/${MATCH_ID}/chat`, { token, body: { text } }));
      if (sent) setText('');
    } catch (reason) {
      setError((reason as Error).message); // the message stays in the box
    } finally {
      setSending(false);
      input.current?.focus();
    }
  }

  return (
    <div className="chat">
      <div
        className="messages"
        ref={list}
        role="log"
        aria-label="Fan chat"
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          atBottom.current = scrollHeight - scrollTop - clientHeight < 60;
        }}
      >
        {messages === null && <p className="quiet">Loading messages</p>}
        {messages?.length === 0 && <p className="quiet">No messages yet. Say what you think of that last over.</p>}
        {messages?.map((message) => (
          <article key={message.id} className={message.userId === session?.user.id ? 'mine' : undefined}>
            <header>
              <strong>{message.name}</strong>
              <time dateTime={message.createdAt}>{time.format(new Date(message.createdAt))}</time>
            </header>
            <p>{message.text}</p>
          </article>
        ))}
      </div>
      <form onSubmit={send}>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="compose">
          <input
            ref={input}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={300}
            placeholder="Message other fans"
            aria-label="Message other fans"
            autoComplete="off"
            enterKeyHint="send"
          />
          <button className="primary" disabled={!text.trim() || sending}>Send</button>
        </div>
      </form>
    </div>
  );
}
