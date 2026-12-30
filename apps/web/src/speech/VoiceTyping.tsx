import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Api, SpeechLanguage, SpeechSetup } from '../api';
import { Icon } from '../icons';
import { tr } from '../i18n';
import { type Field, fieldOf, write } from './field';
import { inOrder, languageName, savedSpeech, saveSpeech } from './languages';
import { canRecord, listen, whyNot } from './microphone';
import { type Box, bubblePlace, visiblePart } from './place';
import { isKept, Recognizer, whole } from './recognizer';
import './speech.css';

type Phase =
  | { is: 'idle' }
  /** Choosing a language: the first time, or to change it. */
  | { is: 'ask'; setup: SpeechSetup; kept: Set<string> }
  | { is: 'loading'; share: number }
  | { is: 'listening'; language: SpeechLanguage }
  | { is: 'finishing'; language: SpeechLanguage }
  | { is: 'error'; message: string };

/** A microphone nobody speaks into turns itself off. */
const SILENCE = 60_000;
/** The engine takes about 120 MB of memory, so it goes when it isn't used. */
const KEEP = 5 * 60_000;
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const KEYS = mac ? '⌘⇧D' : 'Ctrl+Shift+D';

/** Puts a microphone on the text box or editor being written in. What is said there is written at the cursor. */
export function VoiceTyping({ api }: { api: Api }) {
  const [field, setField] = useState<Field | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [phase, setPhase] = useState<Phase>({ is: 'idle' });
  const [open, setOpen] = useState('');
  const layer = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const [height, setHeight] = useState(0);

  // What the listeners below need as it is now, not as it was when they were added.
  const now = useRef({ field, phase, open });
  now.current = { field, phase, open };
  const engine = useRef<Recognizer | null>(null);
  const microphone = useRef<(() => void) | null>(null);
  /** Goes up with every start and stop, so work that finishes late knows it is no longer wanted. */
  const turn = useRef(0);
  const quiet = useRef(0);
  const unused = useRef(0);

  const silence = () => {
    microphone.current?.();
    microphone.current = null;
    clearTimeout(quiet.current);
    clearTimeout(unused.current);
    unused.current = window.setTimeout(() => {
      engine.current?.close();
      engine.current = null;
    }, KEEP);
  };
  const fail = useCallback((message: string) => {
    turn.current++;
    silence();
    engine.current?.close();
    engine.current = null;
    setOpen('');
    setPhase({ is: 'error', message });
  }, []);

  /** Ends it now: what was heard so far is written as it stands. */
  const leave = useCallback(() => {
    const { field: at, phase: p, open: rest } = now.current;
    turn.current++;
    if (p.is === 'listening' || p.is === 'finishing') {
      engine.current?.cancel();
      if (at) write(at, whole(rest));
    }
    silence();
    setOpen('');
    setPhase({ is: 'idle' });
  }, []);

  /** Ends it after the last words have been worked out. */
  const stop = useCallback(async () => {
    const { phase: p } = now.current;
    if (p.is !== 'listening') return leave();
    const mine = turn.current;
    microphone.current?.();
    microphone.current = null;
    setPhase({ is: 'finishing', language: p.language });
    await engine.current?.finish();
    if (turn.current !== mine) return;
    turn.current++;
    silence();
    setOpen('');
    setPhase({ is: 'idle' });
  }, [leave]);

  const start = useCallback(async (setup: SpeechSetup, language: SpeechLanguage) => {
    const mine = ++turn.current;
    const at = now.current.field;
    const stale = () => turn.current !== mine;
    clearTimeout(unused.current);
    saveSpeech(language);
    setPhase({ is: 'loading', share: 0 });
    at?.focus();
    try {
      if (engine.current?.language.id !== language.id) {
        engine.current?.close();
        engine.current = null;
        const loaded = await Recognizer.load(setup, language, api.speechFile, (share) => !stale() && setPhase({ is: 'loading', share }));
        if (stale()) return loaded.close();
        engine.current = loaded;
      }
      const recognizer = engine.current!;
      const wait = () => {
        clearTimeout(quiet.current);
        quiet.current = window.setTimeout(() => void stop(), SILENCE);
      };
      recognizer.begin(({ text, open: rest }) => {
        if (stale() || !at) return;
        write(at, text);
        setOpen(rest);
        if (text || rest) wait();
      }, (e) => !stale() && fail(tr(`Voice typing stopped: ${e.message}`)));
      const off = await listen((piece) => {
        if (stale()) return;
        const loud = Math.min(1, Math.sqrt(piece.reduce((sum, s) => sum + s * s, 0) / piece.length) * 8);
        meter.current?.style.setProperty('--loud', loud.toFixed(2));
        recognizer.hear(piece);
      }, () => void stop());
      if (stale()) return off();
      microphone.current = off;
      wait();
      setOpen('');
      setPhase({ is: 'listening', language });
    } catch (e) {
      if (!stale()) fail(whyNot(e));
    }
  }, [api, fail, stop]);

  const ask = useCallback(async (setup: SpeechSetup) => {
    const kept = new Set<string>();
    await Promise.all(setup.languages.map(async (l) => (await isKept(l)) && kept.add(l.id)));
    setPhase({ is: 'ask', setup, kept });
  }, []);

  const press = useCallback(async () => {
    const { phase: p } = now.current;
    if (p.is === 'listening') return void stop();
    if (p.is !== 'idle' && p.is !== 'error') return leave();
    if (!canRecord()) return fail(tr('Browsers only allow a microphone on a secure address. Open Trace with https, or on the computer it runs on.'));
    const mine = ++turn.current;
    try {
      const setup = await api.speech();
      if (turn.current !== mine) return;
      const last = savedSpeech(setup.languages);
      if (last) await start(setup, last);
      else await ask(setup);
    } catch (e) {
      if (turn.current === mine) fail((e as Error).message);
    }
  }, [api, ask, fail, leave, start, stop]);

  /** Back to the list of languages, with what was said so far written down. */
  const change = async () => {
    leave();
    try {
      await ask(await api.speech());
    } catch (e) {
      fail((e as Error).message);
    }
  };

  useEffect(() => {
    const inside = (n: unknown) => n instanceof Node && !!layer.current?.contains(n);
    const enter = (e: FocusEvent) => {
      if (inside(e.target)) return;
      const next = fieldOf(e.target);
      if (next === now.current.field) return;
      if (now.current.phase.is !== 'idle') leave();
      setField(next);
    };
    const out = (e: FocusEvent) => {
      const { field: at } = now.current;
      // Going to another window leaves the cursor where it is.
      if (!at || inside(e.relatedTarget) || !document.hasFocus()) return;
      if (inside(e.target) && at.contains(e.relatedTarget as Node | null)) return;
      // Before the click that took the cursor away does its work, so Save has every word.
      if (now.current.phase.is !== 'idle') leave();
      if (!e.relatedTarget) setTimeout(() => !at.contains(document.activeElement) && !inside(document.activeElement) && now.current.field === at && setField(null));
    };
    const key = (e: KeyboardEvent) => {
      const { field: at, phase: p } = now.current;
      if (e.key === 'Escape' && p.is !== 'idle') {
        // Only the microphone goes, not the window that is being written in.
        e.preventDefault();
        e.stopImmediatePropagation();
        at?.focus();
        if (p.is === 'listening') void stop();
        else leave();
      } else if (e.code === 'KeyD' && e.shiftKey && !e.altKey && (mac ? e.metaKey : e.ctrlKey) && at) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void press();
      } else if ((p.is === 'listening' || p.is === 'finishing') && at) {
        // Keys that save: what was said goes in first.
        const command = e.metaKey || e.ctrlKey;
        if ((command && e.code === 'KeyS') || (e.key === 'Enter' && (command || at instanceof HTMLTextAreaElement))) leave();
      }
    };
    // Nobody expects a tab they left to keep listening.
    const hidden = () => document.hidden && now.current.phase.is === 'listening' && void stop();
    document.addEventListener('focusin', enter);
    document.addEventListener('focusout', out);
    window.addEventListener('keydown', key, true);
    document.addEventListener('visibilitychange', hidden);
    // The box may have taken the cursor before this was there.
    setField(fieldOf(document.activeElement));
    return () => {
      document.removeEventListener('focusin', enter);
      document.removeEventListener('focusout', out);
      window.removeEventListener('keydown', key, true);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [leave, press, stop]);

  // Turned off, or signed out.
  useEffect(() => () => {
    turn.current++;
    microphone.current?.();
    engine.current?.close();
    clearTimeout(quiet.current);
    clearTimeout(unused.current);
  }, []);

  useLayoutEffect(() => {
    if (!field) return setBox(null);
    const place = () => {
      if (!field.isConnected) {
        leave();
        return setField(null);
      }
      setBox(visiblePart(field));
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(field);
    sizes.observe(document.body);
    // A box that closes takes its microphone along.
    const gone = new MutationObserver(() => !field.isConnected && place());
    gone.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      sizes.disconnect();
      gone.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [field, leave]);
  useLayoutEffect(() => setHeight(bubble.current?.offsetHeight ?? 0), [phase, open, box]);

  // Menus and dialogs close when something outside them is pressed; this belongs to the box it sits on.
  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    const hold = (e: Event) => {
      e.stopPropagation();
      if (!(e.target as Element).closest('select')) e.preventDefault();
    };
    el.addEventListener('mousedown', hold);
    return () => el.removeEventListener('mousedown', hold);
  }, [!!box]);

  if (!field || !box) return null;
  const on = phase.is === 'listening' || phase.is === 'finishing';
  const right = Math.max(8, innerWidth - box.right);
  return createPortal(
    <div className="speech" ref={layer}>
      <button
        type="button"
        className={`speech-mic${on ? ' on' : ''}`}
        style={{ top: box.bottom - 32, right: right + 6 }}
        aria-pressed={on}
        aria-label={on ? tr('Stop voice typing') : tr('Voice typing')}
        title={on ? tr(`Stop voice typing (${KEYS})`) : tr(`Voice typing (${KEYS})`)}
        onClick={() => void press()}
      >
        {on ? <span className="speech-stop" /> : <Icon name="mic" />}
      </button>
      {phase.is !== 'idle' && (
        <div className="speech-bubble" ref={bubble} style={{ right, ...bubblePlace(box, height, innerHeight) } as CSSProperties}>
          {phase.is === 'ask' && <Ask setup={phase.setup} kept={phase.kept} onStart={(l) => void start(phase.setup, l)} />}
          {phase.is === 'loading' && (
            <div role="status">
              {phase.share < 1 ? <>Downloading the voice files… {Math.round(phase.share * 100)}%</> : <>Getting ready…</>}
              <progress value={phase.share} max={1} />
            </div>
          )}
          {on && (
            <>
              <div className="speech-head">
                <span className="speech-meter" ref={meter} aria-hidden="true"><i /><i /><i /><i /></span>
                <b role="status">{phase.is === 'listening' ? <>Listening</> : <>Finishing…</>}</b>
                <button type="button" className="link" title="Speak another language" onClick={() => void change()}>{languageName(phase.language.id)}</button>
              </div>
              <p className={open ? 'speech-open' : 'meta'} lang={open ? phase.language.id : undefined} dir="auto">{open || tr('Speak now. Each sentence is written when it is finished.')}</p>
            </>
          )}
          {phase.is === 'error' && (
            <>
              <p className="error" role="alert">{phase.message}</p>
              <button type="button" onClick={() => void press()}>Try again</button>
            </>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

function Ask({ setup, kept, onStart }: { setup: SpeechSetup; kept: Set<string>; onStart: (l: SpeechLanguage) => void }) {
  const [languages] = useState(() => inOrder(setup.languages));
  const [id, setId] = useState(() => savedSpeech(setup.languages)?.id ?? languages[0].id);
  const chosen = languages.find((l) => l.id === id)!;
  const size = Math.round((chosen.model.bytes + setup.vad.bytes) / 1e6);
  return (
    <form onSubmit={(e) => (e.preventDefault(), onStart(chosen))}>
      <label>
        Which language will you speak?
        <select autoFocus value={id} onChange={(e) => setId(e.target.value)}>
          {languages.map((l) => <option key={l.id} value={l.id}>{languageName(l.id)}</option>)}
        </select>
      </label>
      <p className="meta">
        {kept.has(id) ? <span>Ready on this device.</span> : <span>Downloads {size} MB, once.</span>} <span>Your voice stays on this device.</span>
      </p>
      <button className="primary">Start</button>
    </form>
  );
}
