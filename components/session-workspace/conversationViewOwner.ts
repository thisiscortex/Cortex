export interface ConversationViewOwner {
  readonly key: string | null;
  readonly epoch: number;
}

export interface OwnedConversationView<T> {
  readonly owner: ConversationViewOwner;
  readonly value: T;
}

export type ConversationViewUpdate<T> = T | ((current: T) => T);

export function sameConversationViewOwner(
  left: ConversationViewOwner | null | undefined,
  right: ConversationViewOwner | null | undefined,
): boolean {
  return !!left && !!right && left.key === right.key && left.epoch === right.epoch;
}

export function initialConversationView<T>(value: T): OwnedConversationView<T> {
  return { owner: { key: null, epoch: 0 }, value };
}

export function replaceConversationView<T>(
  current: OwnedConversationView<T>,
  key: string | null,
  value: T,
): OwnedConversationView<T> {
  return {
    owner: { key, epoch: current.owner.epoch + 1 },
    value,
  };
}

export function adoptConversationView<T>(
  current: OwnedConversationView<T>,
  sourceOwner: ConversationViewOwner,
  key: string,
  value: T,
): OwnedConversationView<T> | null {
  if (!sameConversationViewOwner(current.owner, sourceOwner)) return null;
  return {
    owner: { key, epoch: sourceOwner.epoch },
    value,
  };
}

export function updateOwnedConversationView<T>(
  current: OwnedConversationView<T>,
  owner: ConversationViewOwner,
  update: ConversationViewUpdate<T>,
): OwnedConversationView<T> {
  if (!sameConversationViewOwner(current.owner, owner)) return current;
  const value = typeof update === 'function'
    ? (update as (current: T) => T)(current.value)
    : update;
  return value === current.value ? current : { ...current, value };
}
