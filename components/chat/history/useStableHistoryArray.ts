import { useRef } from 'react';

/** Page prepends recreate turn slices, but their immutable message objects stay
 * identical. Keep those slices stable without ignoring changed row content. */
export function useStableHistoryArray<T>(values: T[]): T[] {
  const previous = useRef(values);
  if (previous.current.length !== values.length
    || previous.current.some((value, index) => value !== values[index])) {
    previous.current = values;
  }
  return previous.current;
}
