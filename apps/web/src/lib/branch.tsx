'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './auth';

interface BranchContextValue {
  branches: Array<{ id: string; name: string; code: string }>;
  branchId: string | null;
  setBranchId: (id: string | null) => void;
}

const BranchContext = createContext<BranchContextValue | null>(null);
const STORAGE_KEY = 'aurevia-branch';

export function BranchProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const branches = useMemo(() => me?.branches ?? [], [me]);
  const [branchId, setBranchIdState] = useState<string | null>(null);

  useEffect(() => {
    if (!branches.length) {
      setBranchIdState(null);
      return;
    }
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    setBranchIdState(stored && branches.some((b) => b.id === stored) ? stored : branches[0].id);
  }, [branches]);

  const setBranchId = useCallback((id: string | null) => {
    setBranchIdState(id);
    try {
      if (id) localStorage.setItem(STORAGE_KEY, id);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
  }, []);

  const value = useMemo(() => ({ branches, branchId, setBranchId }), [branches, branchId, setBranchId]);
  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>;
}

export function useBranch(): BranchContextValue {
  const ctx = useContext(BranchContext);
  if (!ctx) throw new Error('useBranch must be used inside <BranchProvider>');
  return ctx;
}
