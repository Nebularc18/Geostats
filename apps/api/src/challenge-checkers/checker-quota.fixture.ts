export const quotaMock = {
  $transaction(fn: (tx: unknown) => unknown) { return fn(this); },
  $queryRaw: async () => [{ total: 1, bytes: 100 }]
};
