import { useState, useEffect, useRef } from 'react';

export function useDebounce<T>(
  value: T,
  delay: number = 500,
  shouldSyncImmediately?: (nextValue: T) => boolean,
): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  const shouldSyncRef = useRef(shouldSyncImmediately);
  shouldSyncRef.current = shouldSyncImmediately;
  const isImmediate = Boolean(shouldSyncImmediately?.(value));

  useEffect(() => {
    if (isImmediate || shouldSyncRef.current?.(value)) {
      setDebouncedValue(value);
      return;
    }

    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay, isImmediate]);

  return isImmediate ? value : debouncedValue;
}
