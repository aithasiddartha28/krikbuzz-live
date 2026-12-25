import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { api, ApiError } from '../lib/api';

interface AskMatchPanelProps {
  matchId: string;
}

interface QaItem {
  id: number;
  question: string;
  answer: string;
  isError?: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer right now?',
  'What is the current run rate?',
  'Who has the best bowling figures?',
  'What happened in the last over?',
  'Who won the 2011 World Cup?',
];

export const AskMatchPanel: React.FC<AskMatchPanelProps> = ({ matchId }) => {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [history, setHistory] = useState<QaItem[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [speakAnswers, setSpeakAnswers] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const speakAnswersRef = useRef(speakAnswers);

  speakAnswersRef.current = speakAnswers;

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstanceLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
    };
    setVoiceSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    setHistory([]);
  }, [matchId]);

  const submitQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || asking) return;

    setAsking(true);
    setQuestion('');
    try {
      const res = await api.askMatch(matchId, q);
      setHistory((prev) => [{ id: Date.now(), question: q, answer: res.answer }, ...prev]);

      if (speakAnswersRef.current && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.rate = 1.04;
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to answer right now.';
      setHistory((prev) => [{ id: Date.now(), question: q, answer: msg, isError: true }, ...prev]);
    } finally {
      setAsking(false);
    }
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstanceLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    recognitionRef.current = rec;

    let finalTranscript = '';
    rec.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript = combined.trim();
        }
      }
      setQuestion(combined);
    };

    rec.onerror = () => setIsListening(false);

    rec.onend = () => {
      setIsListening(false);
      if (finalTranscript) {
        void submitQuestion(finalTranscript);
      }
    };

    setIsListening(true);
    rec.start();
  };

  return (
    <section
      aria-label="Ask the match AI analyst"
      className="rounded-2xl bg-[#0D1E25] border border-white/10 flex flex-col h-[520px] lg:h-[600px] overflow-hidden"
    >
      <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-white">
            Ask the Match
          </h2>
          <p className="text-xs text-slate-400">
            Grounded strictly in stored live match data · Never invents stats
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSpeakAnswers((v) => !v)}
          aria-pressed={speakAnswers}
          title="Read AI answers aloud"
          className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border transition-colors ${
            speakAnswers
              ? 'border-[#10B981] bg-emerald-950/60 text-emerald-300'
              : 'border-white/15 text-slate-400 hover:text-white'
          }`}
        >
          {speakAnswers ? (
            <Volume2 className="w-4 h-4" aria-hidden="true" />
          ) : (
            <VolumeX className="w-4 h-4" aria-hidden="true" />
          )}
          <span className="sr-only">Toggle voice answer playback</span>
        </button>
      </div>

      {/* Quick Prompts */}
      <div className="px-4 py-2.5 border-b border-white/10 bg-[#09151B] flex flex-wrap gap-1.5 shrink-0">
        {SAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={asking}
            onClick={() => void submitQuestion(q)}
            className="text-[11px] font-medium px-2.5 py-1.5 rounded-lg border border-white/12 bg-white/5 text-slate-200 hover:border-[#10B981] hover:text-emerald-300 transition-colors disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Answer History */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-[#09151B]" aria-live="polite">
        {asking && (
          <div className="rounded-xl p-3.5 bg-[#12262F] border border-white/10 text-xs text-slate-300">
            Checking live match records...
          </div>
        )}

        {history.length === 0 && !asking ? (
          <div className="h-full flex items-center justify-center text-center text-xs text-slate-400 px-4 leading-relaxed">
            Ask anything about the live scorecard, batters, bowlers, overs, or extras. Out-of-scope
            questions are refused so no stat is ever fabricated.
          </div>
        ) : (
          history.map((item) => (
            <div
              key={item.id}
              className="rounded-xl p-3.5 bg-[#12262F] border border-white/10 space-y-2"
            >
              <p className="text-xs font-semibold text-emerald-300">Q: {item.question}</p>
              <p
                className={`text-sm leading-relaxed ${
                  item.isError ? 'text-red-300' : 'text-slate-100'
                }`}
              >
                {item.answer}
              </p>
            </div>
          ))
        )}
      </div>

      {/* Input & Voice Mic */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="p-3 border-t border-white/10 bg-[#0D1E25] flex items-center gap-2 shrink-0"
      >
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the live match
        </label>
        {voiceSupported && (
          <button
            type="button"
            onClick={toggleVoiceInput}
            aria-label={isListening ? 'Stop voice input' : 'Ask by voice'}
            aria-pressed={isListening}
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
              isListening
                ? 'bg-[#DC2626] text-white'
                : 'border border-white/15 bg-[#09151B] text-white hover:bg-white/10'
            }`}
          >
            {isListening ? (
              <MicOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Mic className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}

        <input
          id="ask-match-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            isListening ? 'Listening... speak your question' : 'Ask about top scorer, run rate...'
          }
          disabled={asking}
          className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-white/15 bg-[#09151B] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#10B981]"
        />

        <button
          type="submit"
          disabled={asking || !question.trim()}
          aria-label="Submit question"
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#10B981] text-[#042318] flex items-center justify-center hover:bg-[#34D399] disabled:opacity-40 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          <Send className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>
    </section>
  );
};
