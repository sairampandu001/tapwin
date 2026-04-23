import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

interface User {
  id: string;
  phone: string;
  name: string;
  email?: string;
  wallet_balance: number;
  is_admin: boolean;
  total_games: number;
  total_wins: number;
}

interface AuthStore {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  setUser: (user: User) => void;
  setToken: (token: string) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
  updateBalance: (balance: number) => void;
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isLoading: false,

      setUser: (user) => set({ user }),
      setToken: (token) => set({ token }),

      logout: () => {
        set({ user: null, token: null });
        if (typeof window !== 'undefined') {
          window.location.href = '/login';
        }
      },

      refreshUser: async () => {
        const token = get().token;
        if (!token) return;
        try {
          const res = await axios.get(`${API_URL}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          set({ user: res.data });
        } catch {
          set({ user: null, token: null });
        }
      },

      updateBalance: (balance) => {
        const user = get().user;
        if (user) set({ user: { ...user, wallet_balance: balance } });
      },
    }),
    {
      name: 'tapwin-auth',
      partialize: (state) => ({ token: state.token, user: state.user }),
    }
  )
);
