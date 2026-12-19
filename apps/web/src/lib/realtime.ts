'use client';

import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL } from './api';

export const SOCKET_URL = API_URL.replace(/\/api\/v1\/?$/, '');

/**
 * Subscribe to authenticated, tenant-scoped realtime events on the /ws namespace.
 * Browsers authenticate with the httpOnly access cookie (withCredentials).
 * Realtime is a delivery hint only — pages always refetch the source of truth.
 */
export function useRealtime(handlers: Record<string, (payload: unknown) => void>, enabled = true): { connected: boolean } {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const [connected, setConnected] = useState(false);
  const eventKey = Object.keys(handlers).sort().join(',');

  useEffect(() => {
    if (!enabled) return;
    const socket = io(`${SOCKET_URL}/ws`, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1500,
    });
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));
    for (const event of eventKey.split(',').filter(Boolean)) {
      socket.on(event, (payload: unknown) => {
        handlersRef.current[event]?.(payload);
      });
    }
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      setConnected(false);
    };
  }, [enabled, eventKey]);

  return { connected };
}
