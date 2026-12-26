import { useEffect, useState } from 'react';

/** Returns `value` after it stops changing for `delay` ms. Used to debounce
 * search inputs so we never fire a request per keystroke or render stale
 * results from an older query. */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
