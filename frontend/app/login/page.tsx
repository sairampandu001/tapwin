'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import api from '@/lib/api';
import { useAuthStore } from '@/store/authStore';

type Step = 'phone' | 'otp' | 'name';

export default function LoginPage() {
  const router = useRouter();
  const { setUser, setToken } = useAuthStore();

  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [name, setName] = useState('');
  const [isNewUser, setIsNewUser] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);

  const startResendTimer = () => {
    setResendTimer(30);
    const id = setInterval(() => {
      setResendTimer(prev => { if (prev <= 1) { clearInterval(id); return 0; } return prev - 1; });
    }, 1000);
  };

  const handleSendOTP = async () => {
    if (phone.length !== 10) return toast.error('Enter a valid 10-digit number');
    setLoading(true);
    try {
      await api.post('/auth/send-otp', { phone });
      toast.success('OTP sent!');
      setStep('otp');
      startResendTimer();
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpChange = (val: string, idx: number) => {
    if (!/^\d*$/.test(val)) return;
    const next = [...otp];
    next[idx] = val;
    setOtp(next);
    if (val && idx < 5) {
      document.getElementById(`otp-${idx + 1}`)?.focus();
    }
    if (next.every(d => d) && next.join('').length === 6) {
      verifyOTP(next.join(''));
    }
  };

  const handleOtpKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'Backspace' && !otp[idx] && idx > 0) {
      document.getElementById(`otp-${idx - 1}`)?.focus();
    }
  };

  const verifyOTP = async (otpStr?: string) => {
    const code = otpStr || otp.join('');
    if (code.length !== 6) return toast.error('Enter complete OTP');
    setLoading(true);
    try {
      const res = await api.post('/auth/verify-otp', { phone, otp: code, name: name || undefined });
      setToken(res.data.token);
      setUser(res.data.user);

      if (res.data.isNewUser) {
        setIsNewUser(true);
        setStep('name');
      } else {
        toast.success(`Welcome back, ${res.data.user.name}! 🎮`);
        router.push('/lobby');
      }
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Invalid OTP');
      setOtp(['', '', '', '', '', '']);
      document.getElementById('otp-0')?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handleSetName = async () => {
    if (!name.trim() || name.length < 2) return toast.error('Enter a valid name (min 2 chars)');
    setLoading(true);
    try {
      await api.put('/auth/profile', { name });
      toast.success(`Welcome to TapWin, ${name}! 🚀`);
      router.push('/lobby');
    } catch {
      toast.error('Failed to update name');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-dark-900 bg-grid flex flex-col items-center justify-center px-4 py-12">
      {/* Background effects */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-64 h-64 bg-neon-cyan/5 rounded-full blur-3xl" />
        <div className="absolute bottom-1/4 right-1/4 w-64 h-64 bg-neon-purple/5 rounded-full blur-3xl" />
      </div>

      {/* Logo */}
      <Link href="/" className="mb-8">
        <div className="font-display text-3xl font-bold text-center">
          <span className="text-white">BUCIIII</span>
          <span className="text-neon-cyan text-glow-cyan"> TAPWIN</span>
        </div>
      </Link>

      {/* Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="glass-strong rounded-3xl p-8 w-full max-w-sm relative z-10"
      >
        <AnimatePresence mode="wait">
          {/* Step 1: Phone */}
          {step === 'phone' && (
            <motion.div
              key="phone"
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30 }}
            >
              <h2 className="font-display text-3xl font-bold text-center mb-1 text-white">ENTER NUMBER</h2>
              <p className="text-gray-400 text-sm text-center mb-8">We'll send you an OTP to verify</p>

              <div className="relative mb-6">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-neon-cyan font-mono font-bold text-lg">+91</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phone}
                  onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onKeyDown={e => e.key === 'Enter' && handleSendOTP()}
                  placeholder="XXXXXXXXXX"
                  className="w-full bg-dark-700 border border-neon-cyan/20 rounded-2xl pl-16 pr-4 py-4 text-white font-mono text-xl tracking-widest focus:outline-none focus:border-neon-cyan focus:shadow-lg focus:shadow-neon-cyan/20 transition-all placeholder-gray-600"
                />
              </div>

              <button
                onClick={handleSendOTP}
                disabled={loading || phone.length !== 10}
                className="btn-neon w-full py-4 bg-neon-cyan text-dark-900 font-display font-bold text-xl rounded-2xl glow-cyan disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                {loading ? '⏳ SENDING...' : 'GET OTP ⚡'}
              </button>

              <p className="text-center text-gray-500 text-xs mt-4 font-mono">
                By continuing, you agree to our{' '}
                <Link href="/terms" className="text-neon-cyan hover:underline">Terms & Conditions</Link>
              </p>
            </motion.div>
          )}

          {/* Step 2: OTP */}
          {step === 'otp' && (
            <motion.div
              key="otp"
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30 }}
            >
              <button onClick={() => setStep('phone')} className="text-neon-cyan text-sm mb-4 flex items-center gap-1 hover:opacity-80">
                ← Back
              </button>
              <h2 className="font-display text-3xl font-bold text-center mb-1 text-white">ENTER OTP</h2>
              <p className="text-gray-400 text-sm text-center mb-2">Sent to +91 {phone}</p>
              <p className="text-neon-cyan text-xs text-center font-mono mb-8">Check console for OTP in dev mode</p>

              {/* OTP boxes */}
              <div className="flex gap-3 justify-center mb-6">
                {otp.map((digit, i) => (
                  <input
                    key={i}
                    id={`otp-${i}`}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={e => handleOtpChange(e.target.value, i)}
                    onKeyDown={e => handleOtpKeyDown(e, i)}
                    className="w-12 h-14 text-center bg-dark-700 border border-neon-cyan/20 rounded-xl text-white font-mono text-2xl font-bold focus:outline-none focus:border-neon-cyan focus:shadow-lg focus:shadow-neon-cyan/20 transition-all"
                  />
                ))}
              </div>

              <button
                onClick={() => verifyOTP()}
                disabled={loading || otp.join('').length !== 6}
                className="btn-neon w-full py-4 bg-neon-cyan text-dark-900 font-display font-bold text-xl rounded-2xl glow-cyan disabled:opacity-50 disabled:cursor-not-allowed transition-all mb-4"
              >
                {loading ? '⏳ VERIFYING...' : 'VERIFY OTP ✓'}
              </button>

              <div className="text-center text-sm">
                {resendTimer > 0 ? (
                  <span className="text-gray-500 font-mono">Resend in {resendTimer}s</span>
                ) : (
                  <button onClick={handleSendOTP} className="text-neon-cyan hover:underline font-semibold">
                    Resend OTP
                  </button>
                )}
              </div>
            </motion.div>
          )}

          {/* Step 3: Name (new users) */}
          {step === 'name' && (
            <motion.div
              key="name"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              <div className="text-center text-5xl mb-4">🎮</div>
              <h2 className="font-display text-3xl font-bold text-center mb-1 text-neon-cyan text-glow-cyan">WELCOME!</h2>
              <p className="text-gray-400 text-sm text-center mb-8">Choose your player name</p>

              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value.slice(0, 20))}
                onKeyDown={e => e.key === 'Enter' && handleSetName()}
                placeholder="Your Name / Gamertag"
                className="w-full bg-dark-700 border border-neon-cyan/20 rounded-2xl px-4 py-4 text-white font-body text-lg focus:outline-none focus:border-neon-cyan transition-all mb-6 placeholder-gray-600 text-center"
              />

              <button
                onClick={handleSetName}
                disabled={loading || name.trim().length < 2}
                className="btn-neon w-full py-4 bg-gradient-to-r from-neon-cyan to-neon-purple text-white font-display font-bold text-xl rounded-2xl disabled:opacity-50 transition-all hover:scale-[1.02]"
              >
                {loading ? '⏳ SAVING...' : 'ENTER THE ARENA 🚀'}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Trust badges */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5 }}
        className="flex gap-4 mt-8 text-xs text-gray-600 font-mono flex-wrap justify-center"
      >
        <span>🔒 SSL Secured</span>
        <span>💳 Razorpay Payments</span>
        <span>🛡️ RNG Certified</span>
      </motion.div>
    </div>
  );
}
