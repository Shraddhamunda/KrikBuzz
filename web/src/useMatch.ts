/** Keeps the page in step with the match, through lost signal, sleep and server restarts. */
import { useEffect, useReducer } from 'react';
import type { BallMessage } from '../../server/src/engine/types';
import { loadSaved, save } from './saved';
import { api, MATCH_ID, type ChatMessage, type LeaderboardRow } from './api';

/** Longer than any match, so a whole match stays in memory. */
const MAX_BALLS = 320;
const MAX_CHAT = 100;
/** A ball comes every couple of seconds, so this much silence means the connection is dead. */
const SILENCE_MS = 10_000;

export interface Match {
  connection: 'connecting' | 'live' | 'offline';
  /** Set when the first load fails. */
  error: string | null;
  /** This playthrough's balls, oldest first. */
  balls: BallMessage[];
  chat: ChatMessage[] | null;
  leaderboard: LeaderboardRow[] | null;
  /** Goes up on every connection, so other parts know to refresh. */
  connections: number;
}

type Action =
  | { type: 'connected' }
  | { type: 'disconnected' }
  | { type: 'failed'; message: string }
  | { type: 'balls'; balls: BallMessage[] }
  | { type: 'restart' }
  | { type: 'commentary'; seq: number; text: string }
  | { type: 'chat'; messages: ChatMessage[]; replace?: boolean }
  | { type: 'leaderboard'; rows: LeaderboardRow[] };

const initial: Match = { connection: 'connecting', error: null, balls: [], chat: null, leaderboard: null, connections: 0 };

function reduce(state: Match, action: Action): Match {
  switch (action.type) {
    case 'connected':
      return { ...state, connection: 'live', error: null, connections: state.connections + 1 };
    case 'disconnected':
      return { ...state, connection: 'offline' };
    case 'failed':
      return { ...state, connection: 'offline', error: action.message };
    case 'balls': {
      const last = state.balls.at(-1)?.seq ?? 0;
      const fresh = action.balls.filter((ball) => ball.seq > last);
      const newest = fresh.at(-1);
      if (!newest) return state;
      const balls = [...state.balls, ...fresh].filter((ball) => ball.runId === newest.runId).slice(-MAX_BALLS);
      // A new match starts with an empty table.
      const newMatch = state.balls.length > 0 && state.balls.at(-1)!.runId !== newest.runId;
      return { ...state, balls, leaderboard: newMatch ? [] : state.leaderboard };
    }
    case 'restart':
      return { ...state, balls: [] };
    case 'commentary':
      return { ...state, balls: state.balls.map((ball) => (ball.seq === action.seq ? { ...ball, commentary: action.text } : ball)) };
    case 'chat': {
      const known = new Map((action.replace ? [] : (state.chat ?? [])).map((m) => [m.id, m]));
      for (const message of action.messages) known.set(message.id, message);
      return { ...state, chat: [...known.values()].sort((a, b) => a.id - b.id).slice(-MAX_CHAT) };
    }
    case 'leaderboard':
      return { ...state, leaderboard: action.rows };
  }
}

export function useMatch(): Match {
  const [state, dispatch] = useReducer(reduce, initial, (empty) => ({ ...empty, balls: loadSaved() }));

  // Save when an over ends or the page is put away, not on every ball.
  const { balls } = state;
  useEffect(() => {
    if (balls.at(-1)?.overComplete) save(balls);
    const saveNow = () => save(balls);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', saveNow);
    return () => {
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', saveNow);
    };
  }, [balls]);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let lastSeq: number | null = null;
    // Replayed balls arrive in a burst. Collect them so the page draws once, not hundreds of times.
    let queue: BallMessage[] = [];
    let frame: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      frame = undefined;
      dispatch({ type: 'balls', balls: queue });
      queue = [];
    };

    const retryLater = () => {
      if (stopped) return;
      clearTimeout(retry);
      // Wait longer each time, with some randomness, so fans do not all return in the same instant.
      const delay = Math.min(10_000, 500 * 2 ** attempts) * (0.5 + Math.random() / 2);
      attempts += 1;
      retry = setTimeout(connect, delay);
    };

    const drop = () => {
      clearTimeout(silence);
      if (!socket) return;
      socket.onclose = socket.onmessage = socket.onopen = null;
      socket.close();
      socket = null;
      dispatch({ type: 'disconnected' });
      retryLater();
    };

    const listenForSilence = () => {
      clearTimeout(silence);
      silence = setTimeout(drop, SILENCE_MS);
    };

    async function connect() {
      if (stopped || socket) return;
      try {
        if (lastSeq === null) {
          const { matches } = await api<{ matches: { id: string; lastSeq: number }[] }>('/matches');
          if (stopped || socket) return;
          const match = matches.find((m) => m.id === MATCH_ID);
          const newest = match?.lastSeq ?? 0;
          let have = loadSaved().at(-1)?.seq ?? 0;
          if (have > newest) {
            // The server's history was reset, so the saved copy is from a match that no longer exists.
            dispatch({ type: 'restart' });
            have = 0;
          }
          lastSeq = Math.max(have, newest - MAX_BALLS);
        }
      } catch (error) {
        dispatch({ type: 'failed', message: (error as Error).message });
        retryLater();
        return;
      }

      const url = new URL('/ws', location.href);
      url.protocol = url.protocol.replace('http', 'ws');
      url.search = new URLSearchParams({ matchId: MATCH_ID, since: String(lastSeq) }).toString();
      socket = new WebSocket(url);
      listenForSilence();
      socket.onopen = () => {
        attempts = 0;
        dispatch({ type: 'connected' });
        // Chat and the table are not replayed, so fetch what was missed.
        api<{ messages: ChatMessage[] }>(`/matches/${MATCH_ID}/chat`)
          .then(({ messages }) => dispatch({ type: 'chat', messages, replace: true }))
          .catch(() => {});
        api<{ leaderboard: LeaderboardRow[] }>(`/matches/${MATCH_ID}/leaderboard?scope=match`)
          .then(({ leaderboard }) => dispatch({ type: 'leaderboard', rows: leaderboard }))
          .catch(() => {});
      };
      socket.onmessage = (event) => {
        listenForSilence();
        const message = JSON.parse(event.data as string);
        if (message.type === 'ball') {
          lastSeq = message.seq;
          queue.push(message);
          frame ??= setTimeout(flush, 16);
        } else if (message.type === 'commentary') {
          if (queue.length > 0) {
            clearTimeout(frame);
            flush(); // the ball it belongs to must be in place first
          }
          dispatch({ type: 'commentary', seq: message.ballSeq, text: message.commentary });
        } else if (message.type === 'chat') {
          dispatch({ type: 'chat', messages: [message.message] });
        } else if (message.type === 'leaderboard') {
          dispatch({ type: 'leaderboard', rows: message.leaderboard });
        }
      };
      socket.onclose = drop;
    }

    const connectNow = () => {
      if (document.visibilityState === 'hidden' || socket) return;
      attempts = 0;
      clearTimeout(retry);
      void connect();
    };

    void connect();
    window.addEventListener('online', connectNow);
    window.addEventListener('offline', drop);
    document.addEventListener('visibilitychange', connectNow);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(silence);
      clearTimeout(frame);
      window.removeEventListener('online', connectNow);
      window.removeEventListener('offline', drop);
      document.removeEventListener('visibilitychange', connectNow);
      if (socket) {
        socket.onclose = socket.onmessage = socket.onopen = null;
        socket.close();
      }
    };
  }, []);

  return state;
}
