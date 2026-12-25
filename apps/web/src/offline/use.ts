import { useSyncExternalStore } from 'react';
import { getState, subscribe } from './client';

/** Whether Trace can be reached, and the changes on this device that it doesn't have yet. */
export const useOffline = () => useSyncExternalStore(subscribe, getState, getState);
