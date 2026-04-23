'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter, useParams } from 'next/navigation';
import toast from 'react-hot-toast';
import api from '@/lib/api';
import { useAuthStore } from '@/store/authStore';
import { getSocket } from '@/lib/socket';

interface Question {
  id: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  category: string;
}

interface Answer {
  questionId: string;
  selectedOption: string | null;
  timeTakenMs: number;
}

const TOTAL_TIME_MS = 60_000;
const OPTIONS = ['A', 'B', 'C', 'D'] as const;
const OPTION_LABELS = { A: 'option_a', B: 'option_b', C: 'option_c', D: 'option_d' } as const;
const OPTION_COLORS = ['border-neon-cyan/30 hover:border-neon-cyan', 'border-neon-purple/30 hover:border-neon-purple', 'border-neon-pink/30 hover:border-neon-pink', 'border-neon-gold/30 hover:border-neon-gold'];
const OPTION_SELECTED = ['border-neon-cyan bg-neon-cyan/10', 'border-neon-purple bg-neon-purple/10', 'border-neon-pink bg-neon-pink/10', 'border-neon-gold bg-neon-gold/10'];
const OPTION_BG = ['text-neon-cyan', 'text-neon-purple', 'text-neon-pink', 'text-neon-gold'];

// Circular Timer
function CircularTimer({ remaining, total }: { remaining: number; total: number }) {
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const progress = remaining / total;
  const offset = circumference * (1 - progress);
  const color = remaining < 10 ? '#FF006E' : remaining < 20 ? '#FFD700' : '#00FFE0';

  return (
    <div className="relative w-24 h-24 flex items-center justify-center">
      <svg width="96" height="96" className="absolute inset-0 -rotate-90">
        <circle cx="48" cy="48" r={radius} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="6" />
        <circle
          cx="48" cy="48" r={radius} fill="none"
          stroke={color} strokeWidth="6"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 0.9s linear, stroke 0.3s ease' }}
        />
      </svg>
      <div className="relative z-10 text-center">
        <span className="font-display font-bold text-2xl" style={{ color }}>{remaining}</span>
        <div className="text-gray-500 text-xs font-mono">SEC</div>
      </div>
    </div>
  );
}

export default function QuizPage() {
  const { id: gameId } = useParams() as { id: string };
  const { user, token } = useAuthStore();
  const router = useRouter();

  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState(60);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [gameStatus, setGameStatus] = useState<string>('WAITING');

  const startTimeRef = useRef<number>(0);
  const questionStartRef = useRef<number>(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const tabWarnings = useRef(0);

  // Anti-cheat: tab visibility
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && started && !submitting) {
        tabWarnings.current++;
        toast.error(`⚠️ Tab switch #${tabWarnings.current} detected! Don't leave the page.`, { duration: 3000 });
        const socket = getSocket(token || undefined);
        socket.emit('tab_hidden', { gameId });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [started, submitting, gameId, token]);

  // Anti-cheat: right-click
  useEffect(() => {
    const block = (e: Event) => e.preventDefault();
    document.addEventListener('contextmenu', block);
    return () => document.removeEventListener('contextmenu', block);
  }, []);

  // Socket: wait for game to go LIVE
  useEffect(() => {
    if (!token) { router.push('/login'); return; }
    const socket = getSocket(token);
    socket.emit('join_game', gameId);

    socket.on('game_started', () => {
      setGameStatus('LIVE');
      loadQuestions();
    });

    // Check initial game status
    api.get(`/games/${gameId}`).then(r => {
      setGameStatus(r.data.status);
      if (r.data.status === 'LIVE') loadQuestions();
      if (r.data.status === 'ENDED') router.push(`/results/${gameId}`);
    }).catch(() => {});

    return () => {
      socket.off('game_started');
      socket.emit('leave_game', gameId);
    };
  }, [gameId, token]);

  const loadQuestions = async () => {
    try {
      const res = await api.get(`/quiz/${gameId}/questions`);
      setQuestions(res.data);
      setAnswers(res.data.map((q: Question) => ({ questionId: q.id, selectedOption: null, timeTakenMs: 0 })));
      setLoading(false);
      startQuiz();
    } catch (e: any) {
      const msg = e.response?.data?.error || 'Failed to load questions';
      toast.error(msg);
      if (msg.includes('submitted')) {
        router.push(`/results/${gameId}`);
      }
    }
  };

  const startQuiz = () => {
    setStarted(true);
    startTimeRef.current = Date.now();
    questionStartRef.current = Date.now();
    setTimeLeft(60);
  };

  // Global 60s countdown
  useEffect(() => {
    if (!started) return;
    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          handleAutoSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current!);
  }, [started]);

  const handleSelectOption = (option: string) => {
    if (submitting) return;
    setSelectedOption(option);
  };

  const handleNextQuestion = useCallback(() => {
    if (submitting) return;

    const timeTaken = Date.now() - questionStartRef.current;
    setAnswers(prev => {
      const next = [...prev];
      next[currentIdx] = { ...next[currentIdx], selectedOption, timeTakenMs: timeTaken };
      return next;
    });

    if (currentIdx < questions.length - 1) {
      setCurrentIdx(i => i + 1);
      setSelectedOption(null);
      questionStartRef.current = Date.now();
    } else {
      // Last question – submit
      const finalAnswers = [...answers];
      finalAnswers[currentIdx] = { ...finalAnswers[currentIdx], selectedOption, timeTakenMs: timeTaken };
      submitAnswers(finalAnswers);
    }
  }, [currentIdx, questions.length, selectedOption, answers, submitting]);

  const handleAutoSubmit = () => {
    const timeTaken = Date.now() - questionStartRef.current;
    const finalAnswers = [...answers];
    finalAnswers[currentIdx] = { ...finalAnswers[currentIdx], timeTakenMs: timeTaken };
    submitAnswers(finalAnswers);
  };

  const submitAnswers = async (finalAnswers: Answer[]) => {
    if (submitting) return;
    setSubmitting(true);
    clearInterval(timerRef.current!);

    const totalTimeTaken = Date.now() - startTimeRef.current;

    try {
      await api.post(`/quiz/${gameId}/submit`, {
        answers: finalAnswers,
        totalTimeTaken
      });
      toast.success('Answers submitted! Checking results...');
      router.push(`/results/${gameId}`);
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Submission failed');
      router.push(`/results/${gameId}`);
    }
  };

  const q = questions[currentIdx];

  // ── Waiting for game to start ──────────────────────────────────────
  if (gameStatus === 'WAITING' || gameStatus === 'PAYMENT') {
    return (
      <div className="quiz-screen bg-dark-900 bg-grid flex flex-col items-center justify-center px-4">
        <motion.div
          animate={{ scale: [1, 1.05, 1] }}
          transition={{ repeat: Infinity, duration: 2 }}
          className="text-8xl mb-8"
        >⏳</motion.div>
        <h2 className="font-display text-3xl font-bold text-neon-cyan text-glow-cyan mb-2">WAITING FOR GAME</h2>
        <p className="text-gray-400 text-center mb-6">The host will start the game soon. Stay on this page!</p>
        <div className="flex gap-2">
          {[...Array(3)].map((_, i) => (
            <motion.div key={i} className="w-3 h-3 bg-neon-cyan rounded-full"
              animate={{ scale: [1, 1.5, 1], opacity: [0.5, 1, 0.5] }}
              transition={{ repeat: Infinity, duration: 1.2, delay: i * 0.2 }}
            />
          ))}
        </div>
      </div>
    );
  }

  // ── Loading questions ──────────────────────────────────────────────
  if (loading) {
    return (
      <div className="quiz-screen bg-dark-900 flex items-center justify-center">
        <div className="text-center">
          <motion.div className="text-6xl mb-4" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}>
            ⚡
          </motion.div>
          <p className="text-neon-cyan font-display text-xl">LOADING ARENA...</p>
        </div>
      </div>
    );
  }

  // ── No questions ───────────────────────────────────────────────────
  if (!q) return null;

  const isLast = currentIdx === questions.length - 1;

  return (
    <div className="quiz-screen bg-dark-900 no-select" style={{ touchAction: 'manipulation' }}>
      {/* Progress bar */}
      <div className="h-1 bg-dark-700">
        <motion.div
          animate={{ width: `${((currentIdx + 1) / questions.length) * 100}%` }}
          className="h-full bg-gradient-to-r from-neon-cyan to-neon-purple"
        />
      </div>

      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 safe-top">
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-gray-500 uppercase">Question</span>
          <span className="font-display font-bold text-white text-lg">
            {currentIdx + 1}<span className="text-gray-600">/{questions.length}</span>
          </span>
        </div>

        <CircularTimer remaining={timeLeft} total={60} />

        <div className="text-right">
          <div className="text-xs text-gray-500 font-mono">SCORE</div>
          <div className="font-display font-bold text-neon-gold text-lg">
            {answers.filter(a => a.selectedOption).length}/{questions.length}
          </div>
        </div>
      </div>

      {/* Category tag */}
      <div className="px-4 mb-2">
        <span className="px-2 py-0.5 bg-neon-purple/10 border border-neon-purple/20 rounded text-neon-purple text-xs font-mono uppercase">
          {q.category}
        </span>
      </div>

      {/* Question */}
      <AnimatePresence mode="wait">
        <motion.div
          key={q.id}
          initial={{ opacity: 0, x: 30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -30 }}
          transition={{ duration: 0.2 }}
          className="flex-1 overflow-hidden flex flex-col px-4"
        >
          {/* Question text */}
          <div className="glass rounded-2xl p-5 mb-5 min-h-[100px] flex items-center">
            <p className="text-white font-body text-lg leading-relaxed font-medium text-center w-full">
              {q.question_text}
            </p>
          </div>

          {/* Options */}
          <div className="space-y-3 flex-1">
            {OPTIONS.map((opt, i) => {
              const optionText = q[OPTION_LABELS[opt] as keyof Question] as string;
              const isSelected = selectedOption === opt;

              return (
                <motion.button
                  key={opt}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => handleSelectOption(opt)}
                  className={`option-btn w-full p-4 text-left flex items-center gap-4 ${isSelected ? OPTION_SELECTED[i] : OPTION_COLORS[i]}`}
                >
                  <span className={`shrink-0 w-9 h-9 rounded-xl border flex items-center justify-center font-display font-bold text-lg ${isSelected ? `${OPTION_BG[i]} border-current bg-current/10` : `${OPTION_BG[i]} border-current/30`}`}>
                    {opt}
                  </span>
                  <span className="text-white font-body text-base leading-snug">{optionText}</span>
                  {isSelected && (
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      className="ml-auto text-xl"
                    >✓</motion.span>
                  )}
                </motion.button>
              );
            })}
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Next / Submit button */}
      <div className="px-4 py-4 safe-bottom">
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={handleNextQuestion}
          disabled={submitting}
          className={`btn-neon w-full py-4 rounded-2xl font-display font-bold text-xl transition-all
            ${selectedOption
              ? 'bg-neon-cyan text-dark-900 glow-cyan hover:scale-[1.02]'
              : 'bg-dark-600 text-gray-400 border border-gray-700'
            } disabled:opacity-50`}
        >
          {submitting ? '⏳ SUBMITTING...' :
           !selectedOption ? 'TAP AN ANSWER ↑' :
           isLast ? '🏁 SUBMIT ANSWERS' : 'NEXT →'}
        </motion.button>

        {!selectedOption && !isLast && (
          <button
            onClick={handleNextQuestion}
            className="w-full text-center text-xs text-gray-600 font-mono mt-2 py-1"
          >
            Skip question →
          </button>
        )}
      </div>
    </div>
  );
}
