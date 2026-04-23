'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import confetti from 'canvas-confetti';
import api from '@/lib/api';
import { useAuthStore } from '@/store/authStore';

// Inline tiny confetti lib call
const fireConfetti = () => {
  // Use canvas-confetti if available, otherwise skip
  try {
    const c = (window as any).confetti;
    if (c) {
      c({ particleCount: 120, spread: 80, origin: { y: 0.6 }, colors: ['#00FFE0', '#FFD700', '#FF006E', '#B400FF'] });
    }
  } catch {}
};

interface Participant {
  rank: number;
  score: number;
  time_taken: number;
  winnings: number;
  name: string;
  phone: string;
}

interface MyResult {
  participant: {
    rank: number;
    score: number;
    time_taken: number;
    winnings: number;
    total_players: number;
    title: string;
    prize_pool: number;
    entry_fee: number;
  };
  submissions: any[];
}

const rankEmoji = (r: number) => r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `#${r}`;
const rankColor = (r: number) => r === 1 ? 'text-neon-gold text-glow-gold' : r === 2 ? 'text-gray-300' : r === 3 ? 'text-yellow-600' : 'text-gray-400';

export default function ResultsPage() {
  const { id: gameId } = useParams() as { id: string };
  const { user, refreshUser } = useAuthStore();
  const router = useRouter();

  const [myResult, setMyResult] = useState<MyResult | null>(null);
  const [leaderboard, setLeaderboard] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'mine' | 'board'>('mine');

  useEffect(() => {
    const load = async () => {
      try {
        const [myRes, lbRes] = await Promise.allSettled([
          api.get(`/games/${gameId}/my-result`),
          api.get(`/games/${gameId}/leaderboard`),
        ]);

        if (myRes.status === 'fulfilled') {
          setMyResult(myRes.value.data);
          const rank = myRes.value.data.participant.rank;
          if (rank && rank <= 3) {
            setTimeout(fireConfetti, 500);
          }
        }
        if (lbRes.status === 'fulfilled') setLeaderboard(lbRes.value.data);
      } catch {}
      finally {
        setLoading(false);
        refreshUser();
      }
    };
    load();
    // Poll results if game might still be processing
    const id = setTimeout(load, 5000);
    return () => clearTimeout(id);
  }, [gameId]);

  const p = myResult?.participant;

  if (loading) {
    return (
      <div className="min-h-screen bg-dark-900 flex items-center justify-center">
        <div className="text-center">
          <motion.div className="text-6xl mb-4" animate={{ rotate: [0, 10, -10, 0] }} transition={{ repeat: Infinity, duration: 1 }}>
            🏆
          </motion.div>
          <p className="text-neon-cyan font-display text-xl animate-pulse">TALLYING RESULTS...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-dark-900 bg-grid pb-24">
      {/* Header */}
      <div className="glass safe-top">
        <div className="max-w-lg mx-auto px-4 py-4 text-center">
          <Link href="/lobby" className="float-left text-neon-cyan text-sm hover:opacity-80">← Lobby</Link>
          <h1 className="font-display text-xl font-bold text-white">RESULTS</h1>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 py-6">
        {/* My rank card */}
        {p && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 200 }}
            className="glass rounded-3xl p-6 text-center mb-6 relative overflow-hidden"
          >
            {/* Glow bg for top 3 */}
            {p.rank <= 3 && (
              <div className="absolute inset-0 opacity-10"
                style={{ background: p.rank === 1 ? 'radial-gradient(circle, #FFD700, transparent)' : p.rank === 2 ? 'radial-gradient(circle, #C0C0C0, transparent)' : 'radial-gradient(circle, #CD7F32, transparent)' }}
              />
            )}

            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.2, type: 'spring', stiffness: 300 }}
              className="text-7xl mb-2"
            >
              {p.rank ? rankEmoji(p.rank) : '⏳'}
            </motion.div>

            {p.rank ? (
              <>
                <div className={`font-display text-5xl font-bold mb-1 ${rankColor(p.rank)}`}>
                  RANK #{p.rank}
                </div>
                <p className="text-gray-400 text-sm mb-4">out of {p.total_players} players</p>
              </>
            ) : (
              <p className="text-gray-400 text-lg mb-4">Results being calculated...</p>
            )}

            {/* Score and winnings */}
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div className="glass rounded-2xl p-4">
                <div className="font-display text-3xl font-bold text-neon-cyan">{p.score}</div>
                <div className="text-gray-500 text-xs font-mono">CORRECT</div>
              </div>
              <div className="glass rounded-2xl p-4">
                <div className={`font-display text-3xl font-bold ${p.winnings > 0 ? 'text-neon-gold' : 'text-gray-500'}`}>
                  {p.winnings > 0 ? `₹${Number(p.winnings).toFixed(0)}` : '—'}
                </div>
                <div className="text-gray-500 text-xs font-mono">WINNINGS</div>
              </div>
            </div>

            {p.winnings > 0 ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.5 }}
                className="px-4 py-3 bg-neon-gold/10 border border-neon-gold/30 rounded-2xl"
              >
                <p className="text-neon-gold font-bold">🎉 ₹{Number(p.winnings).toFixed(2)} credited to your wallet!</p>
              </motion.div>
            ) : p.rank ? (
              <div className="px-4 py-3 bg-dark-700 rounded-2xl">
                <p className="text-gray-400 text-sm">Better luck next time! Keep practicing 💪</p>
              </div>
            ) : null}
          </motion.div>
        )}

        {/* Tabs */}
        <div className="flex glass rounded-2xl p-1 mb-4">
          {(['mine', 'board'] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 py-2.5 rounded-xl font-display font-bold text-sm transition-all ${tab === t ? 'bg-neon-cyan text-dark-900' : 'text-gray-400 hover:text-white'}`}
            >
              {t === 'mine' ? '📊 My Answers' : '🏆 Leaderboard'}
            </button>
          ))}
        </div>

        {/* My answers tab */}
        {tab === 'mine' && myResult?.submissions && (
          <div className="space-y-3">
            {myResult.submissions.map((s, i) => (
              <motion.div
                key={s.id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                className={`glass rounded-xl p-4 border ${s.is_correct ? 'border-neon-green/30' : 'border-neon-pink/30'}`}
              >
                <div className="flex items-start gap-3">
                  <span className="text-xl shrink-0">{s.is_correct ? '✅' : '❌'}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm mb-1 leading-snug">{s.question_text}</p>
                    <div className="flex gap-2 text-xs font-mono flex-wrap">
                      <span className={s.is_correct ? 'text-neon-green' : 'text-neon-pink'}>
                        Your answer: {s.selected_option || 'Skipped'}
                      </span>
                      {!s.is_correct && (
                        <span className="text-neon-green">Correct: {s.correct_option}</span>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Leaderboard tab */}
        {tab === 'board' && (
          <div className="space-y-2">
            {leaderboard.length === 0 ? (
              <div className="text-center py-10 text-gray-500">
                <p>Leaderboard updating...</p>
              </div>
            ) : (
              leaderboard.map((entry, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04 }}
                  className={`glass rounded-2xl p-4 flex items-center gap-4 ${entry.phone === user?.phone ? 'border border-neon-cyan/40' : ''}`}
                >
                  <span className={`font-display text-2xl font-bold w-10 text-center shrink-0 ${rankColor(entry.rank)}`}>
                    {rankEmoji(entry.rank)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white truncate">{entry.name}</span>
                      {entry.phone === user?.phone && <span className="text-xs text-neon-cyan font-mono shrink-0">YOU</span>}
                    </div>
                    <span className="text-gray-500 text-xs font-mono">{entry.score}/10 correct • {(entry.time_taken / 1000).toFixed(1)}s</span>
                  </div>
                  {entry.winnings > 0 && (
                    <span className="font-display font-bold text-neon-gold shrink-0">₹{Number(entry.winnings).toFixed(0)}</span>
                  )}
                </motion.div>
              ))
            )}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex gap-4 mt-8">
          <Link href="/lobby" className="flex-1 btn-neon py-4 border border-neon-cyan/30 text-neon-cyan font-display font-bold text-lg rounded-2xl text-center hover:bg-neon-cyan/10 transition-all">
            ← LOBBY
          </Link>
          <Link href="/wallet" className="flex-1 btn-neon py-4 bg-neon-gold text-dark-900 font-display font-bold text-lg rounded-2xl text-center hover:scale-[1.02] transition-all">
            💰 WALLET
          </Link>
        </div>
      </div>
    </div>
  );
}
